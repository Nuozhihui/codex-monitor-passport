import { createHmac, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { isIPv4 } from 'node:net';
import http from 'node:http';
import { z } from 'zod';
import { LAN_PROTOCOL, LAN_VERSION } from '../../../shared/types/Handheld';

export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
export const wireBase = { protocol: z.literal(LAN_PROTOCOL), version: z.literal(LAN_VERSION) };
export const discoverySchema = z.object({
  ...wireBase, type: z.literal('discovery.response'), nonce: z.string().regex(/^[a-f0-9]{32}$/),
  deviceId: idSchema, name: z.string().min(1).max(64), model: z.literal('ai-passport'),
  firmware: z.string().max(64), httpPort: z.number().int().min(1024).max(65535),
});
export const pairStatusSchema = z.object({
  ...wireBase, type: z.literal('pair.status'), deviceId: idSchema, requestId: z.uuid(),
  state: z.enum(['pending', 'approved', 'rejected', 'expired', 'busy']), pairingId: z.uuid().optional(),
});
export function localAddress(address: string) {
  if (!isIPv4(address)) return false;
  const p = address.split('.').map(Number);
  return p[0] === 10 || p[0] === 192 && p[1] === 168 || p[0] === 172 && p[1] >= 16 && p[1] <= 31;
}
export function ipv4Number(address: string) { return address.split('.').reduce((n, p) => (n * 256 + Number(p)) >>> 0, 0); }
export function sameSubnet(address: string, local: string, netmask: string) {
  return (ipv4Number(address) & ipv4Number(netmask)) === (ipv4Number(local) & ipv4Number(netmask));
}
export function lanInterfaces() {
  return Object.entries(networkInterfaces()).flatMap(([name, items]) => (items || [])
    .filter(i => i.family === 'IPv4' && !i.internal && localAddress(i.address))
    .map(i => {
      const n = (ipv4Number(i.address) | ~ipv4Number(i.netmask)) >>> 0;
      const broadcast = [24, 16, 8, 0].map(shift => (n >>> shift) & 255).join('.');
      return { name, address: i.address, netmask: i.netmask, broadcast };
    }));
}
export function isOnLan(address: string) {
  return localAddress(address) && lanInterfaces().some(i => sameSubnet(address, i.address, i.netmask));
}
export function signature(secret: string, raw: string | Buffer) {
  return createHmac('sha256', Buffer.from(secret, 'hex')).update(raw).digest('hex');
}
export function verifySignature(secret: string, raw: string | Buffer, supplied: unknown) {
  if (typeof supplied !== 'string' || !/^[a-f0-9]{64}$/.test(supplied)) return false;
  return timingSafeEqual(Buffer.from(signature(secret, raw), 'hex'), Buffer.from(supplied, 'hex'));
}
/** Literal IP only: no redirects, DNS, system proxy, or returned URL to follow. */
export async function deviceRequest(
  endpoint: { address: string; port: number }, method: string, route: string,
  body?: unknown, secret?: string, signal?: AbortSignal,
): Promise<{ status: number; data: any }> {
  if (!isIPv4(endpoint.address) || !Number.isInteger(endpoint.port) || endpoint.port < 1024 || endpoint.port > 65535) throw new Error('设备地址或端口无效');
  const raw = body === undefined ? '' : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: endpoint.address, port: endpoint.port, method, path: route,
      agent: false, signal, headers: {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(raw),
        ...(secret ? { 'X-Folo-Signature': signature(secret, raw || method + '\n' + route) } : {}),
      } }, res => {
      let length = 0; const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => {
        length += chunk.length;
        if (length > 8192) { res.destroy(new Error('设备响应超过 8192 字节')); return; }
        chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        try {
          if (secret && !verifySignature(secret, bytes, res.headers['x-folo-signature'])) throw new Error('设备签名校验失败，请重新检查配对');
          if (![200, 202].includes(res.statusCode || 0)) throw new Error('设备 HTTP 状态 ' + res.statusCode);
          const data = JSON.parse(bytes.toString('utf8'));
          resolve({ status: res.statusCode!, data });
        } catch (e) { reject(e); }
      });
    });
    const timer = setTimeout(() => req.destroy(new Error('设备请求超时')), 3000);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
    req.end(raw);
  });
}
