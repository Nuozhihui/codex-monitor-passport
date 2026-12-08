import dgram from 'node:dgram';
import os from 'node:os';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LAN_PROTOCOL, LAN_VERSION, DISCOVERY_PORT, LAN_MAX_BYTES } from '../../../shared/types/Handheld';
import type { HandheldDevice, LanSettings, LanStatus, PairedHandheld, PendingPair } from '../../../shared/types/Handheld';
import { deviceRequest, discoverySchema, idSchema, isOnLan, lanInterfaces, pairStatusSchema, sameSubnet, wireBase } from './handheld-wire';
import { HandheldStorage, protectSecret, unprotectSecret } from './handheld-storage';
import { safeError } from '../core/security';

export const lanSettingsSchema = z.object({
  enabled: z.boolean(), includeText: z.boolean(), intervalMs: z.number().int().min(2000).max(60000),
  taskLimit: z.number().int().min(1).max(8), sessionId: z.string().max(200),
});
const defaults: LanSettings = { enabled: true, includeText: true, intervalMs: 3000, taskLimit: 4, sessionId: '' };
function closeSocket(socket: dgram.Socket) { try { socket.close(); } catch { /* already closed or not bound */ } }
const peerSchema = z.object({ deviceId: idSchema, pairingId: z.uuid(), name: z.string().max(64),
  model: z.literal('ai-passport'), firmware: z.string().max(64), address: z.ipv4(),
  port: z.number().int().min(1024).max(65535), pairedAt: z.number(), paused: z.boolean(),
  protectedSecret: z.string().max(10000),
});
interface Peer { view: PairedHandheld; secret: string; protectedSecret: string; nextAttempt: number; failures: number; }
interface Attempt { view: PendingPair; secret: string; endpoint: HandheldDevice; controller: AbortController; }
interface Dependencies {
  interfaces?: typeof lanInterfaces;
  endpointAllowed?: (address: string) => boolean;
  protect?: typeof protectSecret;
  unprotect?: typeof unprotectSecret;
}

export class HandheldService {
  settings: LanSettings = { ...defaults };
  pcId: string = randomUUID();
  pcName = os.hostname().slice(0, 64);
  storageError: string | null = null;
  discovered = new Map<string, HandheldDevice>();
  peers = new Map<string, Peer>();
  attempts = new Map<string, Attempt>();
  scanning = false;
  scannedAt: number | null = null;
  scanError: string | null = null;
  private storage: HandheldStorage;
  private interfaces: typeof lanInterfaces;
  private endpointAllowed: (address: string) => boolean;
  private protect: typeof protectSecret;
  private stopped = false;
  private started = false;
  private timer?: NodeJS.Timeout;
  private scanSockets = new Set<dgram.Socket>();
  private scanJob?: Promise<void>;
  private pairJobs = new Set<Promise<void>>();
  private syncJob?: Promise<void>;
  private inflight = new Map<string, AbortController>();

  constructor(dir: string, private projection: () => any, deps: Dependencies = {}) {
    this.storage = new HandheldStorage(dir);
    this.interfaces = deps.interfaces || lanInterfaces;
    this.endpointAllowed = deps.endpointAllowed || isOnLan;
    this.protect = deps.protect || protectSecret;
    try {
      const stored = this.storage.read();
      if (stored) {
        this.pcId = z.uuid().parse(stored.pcId);
        this.settings = lanSettingsSchema.parse(stored.settings);
        const peers = z.array(peerSchema).max(8).parse(stored.peers);
        for (const p of peers) {
          const secret = (deps.unprotect || unprotectSecret)(p.protectedSecret);
          if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error('配对密钥无效');
          const { protectedSecret, ...view } = p;
          this.peers.set(p.deviceId, { secret, protectedSecret, view: { ...view, lastSeen: 0, connected: false, lastSyncAt: null, lastError: null, syncedPackets: 0, lastBytes: 0 }, failures: 0, nextAttempt: 0 });
        }
      } else this.persist();
    } catch {
      // Fail closed: do not overwrite unreadable pairings on startup.
      this.peers.clear(); this.storageError = '配对存储无法读取或解密，请恢复当前用户的数据/权限；已停止配对与同步。';
    }
  }

  private persist() {
    if (this.storageError) throw new Error(this.storageError);
    this.storage.write({ version: 1, pcId: this.pcId, settings: this.settings, peers: [...this.peers.values()].map(p => ({
      deviceId: p.view.deviceId, pairingId: p.view.pairingId, name: p.view.name, model: p.view.model,
      firmware: p.view.firmware, address: p.view.address, port: p.view.port, pairedAt: p.view.pairedAt,
      paused: p.view.paused, protectedSecret: p.protectedSecret,
    })) });
  }

  status(): LanStatus {
    const now = Date.now();
    return structuredClone({ protocol: LAN_PROTOCOL, version: LAN_VERSION, pcId: this.pcId, pcName: this.pcName,
      settings: this.settings, scanning: this.scanning, scannedAt: this.scannedAt, scanError: this.scanError, storageError: this.storageError,
      interfaces: this.interfaces().map(({ name, address, broadcast }) => ({ name, address, broadcast })),
      discovered: [...this.discovered.values()].filter(d => now - d.lastSeen < 60000),
      pending: [...this.attempts.values()].map(p => p.view),
      paired: [...this.peers.values()].map(p => ({ ...p.view, connected: p.view.connected && now - (p.view.lastSyncAt || 0) < Math.max(this.settings.intervalMs * 3, 15000) })),
    });
  }

  configure(input: unknown) {
    const next = lanSettingsSchema.parse(input), previous = this.settings;
    this.settings = next;
    try { this.persist(); } catch (e) { this.settings = previous; throw e; }
    // Abort old projections too, so a privacy/selection change applies to the next packet.
    for (const c of this.inflight.values()) c.abort();
    for (const p of this.peers.values()) p.view.connected = false;
    if (!next.enabled) {
      for (const id of this.attempts.keys()) this.cancel(id);
      for (const s of this.scanSockets) closeSocket(s);
    }
    for (const p of this.peers.values()) p.nextAttempt = 0;
    return this.status();
  }

  start() {
    if (this.started || this.stopped) return;
    this.started = true;
    this.timer = setInterval(() => this.tick(), 1000);
    this.tick();
  }

  private tick() {
    if (this.stopped || !this.settings.enabled || this.storageError) return;
    if (!this.scanning && Date.now() - (this.scannedAt || 0) > 30000) this.scan();
    if (!this.syncJob) {
      this.syncJob = this.syncOnce().catch(e => { this.scanError = safeError(e); }).finally(() => { this.syncJob = undefined; });
    }
  }

  scan() {
    if (this.stopped || !this.settings.enabled || this.storageError) throw new Error(this.storageError || '请先开启局域网同步');
    if (this.scanning) return this.status();
    this.scanning = true; this.scanError = null;
    this.scanJob = this.runScan().catch(e => { this.scanError = safeError(e); }).finally(() => {
      this.scanning = false; this.scannedAt = Date.now(); this.scanJob = undefined;
    });
    return this.status();
  }

  /** Only accept an IP from the UDP packet source, never a claimed URL/address. */
  acceptDiscovery(raw: Buffer, address: string, nonce: string, iface: ReturnType<typeof lanInterfaces>[number]) {
    if (raw.length > 2048 || !this.endpointAllowed(address) || !sameSubnet(address, iface.address, iface.netmask)) return false;
    let value: z.infer<typeof discoverySchema>;
    try { value = discoverySchema.parse(JSON.parse(raw.toString('utf8'))); } catch { return false; }
    if (value.nonce !== nonce || (!this.discovered.has(value.deviceId) && this.discovered.size >= 64)) return false;
    const device: HandheldDevice = { deviceId: value.deviceId, name: value.name, model: value.model, firmware: value.firmware,
      address, port: value.httpPort, lastSeen: Date.now() };
    this.discovered.set(device.deviceId, device);
    const peer = this.peers.get(device.deviceId);
    if (peer) {
      // Challenge signatures are verified before pushing any data to a new address.
      const changed = peer.view.address !== address || peer.view.port !== device.port;
      Object.assign(peer.view, device);
      if (changed) { peer.view.connected = false; peer.nextAttempt = 0; }
    }
    return true;
  }

  private async runScan() {
    for (const [id, d] of this.discovered) if (Date.now() - d.lastSeen > 60000) this.discovered.delete(id);
    const interfaces = this.interfaces();
    if (!interfaces.length) throw new Error('未发现可用 IPv4 局域网网卡，请连接 Wi-Fi 或以太网');
    const errors: string[] = [];
    await Promise.all(interfaces.map(iface => new Promise<void>(resolve => {
      const socket = dgram.createSocket('udp4'), nonce = randomBytes(16).toString('hex');
      this.scanSockets.add(socket);
      let done = false; const timers: NodeJS.Timeout[] = [];
      const finish = () => { if (done) return; done = true; for (const t of timers) clearTimeout(t); this.scanSockets.delete(socket); resolve(); };
      socket.on('close', finish);
      socket.on('error', () => { errors.push(iface.name + ' UDP 发现失败'); closeSocket(socket); finish(); });
      socket.on('message', (raw, info) => { if (!done && !this.stopped && this.settings.enabled) this.acceptDiscovery(raw, info.address, nonce, iface); });
      socket.bind(0, iface.address, () => {
        if (done || this.stopped || !this.settings.enabled) { closeSocket(socket); finish(); return; }
        try { socket.setBroadcast(true); } catch { errors.push(iface.name + ' 无法启用广播'); closeSocket(socket); finish(); return; }
        const raw = Buffer.from(JSON.stringify({ protocol: LAN_PROTOCOL, version: LAN_VERSION,
          type: 'discovery.request', nonce, pcId: this.pcId, pcName: this.pcName }));
        const send = () => { if (!done) socket.send(raw, DISCOVERY_PORT, iface.broadcast, e => { if (e) errors.push(iface.name + ' 广播发送失败'); }); };
        send(); timers.push(setTimeout(send, 600), setTimeout(send, 1600));
      });
      timers.push(setTimeout(() => { if (!done) { closeSocket(socket); finish(); } }, 3500));
    })));
    if (errors.length) this.scanError = [...new Set(errors)].join('；');
  }

  pair(deviceId: string) {
    if (!this.settings.enabled || this.storageError || this.stopped) throw new Error(this.storageError || '局域网同步已关闭');
    const device = this.discovered.get(idSchema.parse(deviceId));
    if (!device || Date.now() - device.lastSeen >= 60000 || !this.endpointAllowed(device.address)) throw new Error('设备发现记录已过期，请重新扫描');
    if (this.peers.has(deviceId)) throw new Error('设备已经配对');
    if (this.peers.size >= 8) throw new Error('最多配对 8 台设备');
    if ([...this.attempts.values()].some(a => ['pending', 'sending'].includes(a.view.state))) throw new Error('已有配对请求等待手持端确认');
    const requestId = randomUUID();
    const attempt: Attempt = { secret: randomBytes(32).toString('hex'), endpoint: { ...device }, controller: new AbortController(),
      view: { requestId, deviceId, name: device.name, code: String(randomInt(100000, 1000000)), state: 'sending', expiresAt: Date.now() + 120000 } };
    this.attempts.set(requestId, attempt);
    while (this.attempts.size > 12) this.attempts.delete(this.attempts.keys().next().value!);
    const job = this.runPair(attempt).finally(() => this.pairJobs.delete(job));
    this.pairJobs.add(job);
    return structuredClone(attempt.view);
  }

  cancel(requestId: string) {
    const attempt = this.attempts.get(requestId);
    if (attempt && ['pending', 'sending'].includes(attempt.view.state)) {
      attempt.view.state = 'cancelled'; attempt.controller.abort();
    }
    return this.status();
  }

  private async runPair(a: Attempt) {
    const v = a.view;
    try {
      const request = { protocol: LAN_PROTOCOL, version: LAN_VERSION, type: 'pair.request', requestId: v.requestId,
        pcId: this.pcId, pcName: this.pcName, deviceId: v.deviceId, code: v.code, secret: a.secret, expiresIn: 120 };
      const first = await deviceRequest(a.endpoint, 'POST', '/folo/v1/pairings', request, a.secret, a.controller.signal);
      if (a.controller.signal.aborted) return;
      const initial = pairStatusSchema.parse(first.data);
      if (initial.deviceId !== v.deviceId || initial.requestId !== v.requestId || initial.state !== 'pending') throw new Error('设备必须先返回 pending，等待手持端按键确认');
      v.state = 'pending';
      while (Date.now() < v.expiresAt && !a.controller.signal.aborted) {
        await new Promise<void>(resolve => {
          const done = () => { clearTimeout(timer); a.controller.signal.removeEventListener('abort', done); resolve(); };
          const timer = setTimeout(done, 1000); a.controller.signal.addEventListener('abort', done, { once: true });
        });
        if (a.controller.signal.aborted) return;
        const route = `/folo/v1/pairings/${v.requestId}?pcId=${this.pcId}`;
        const response = await deviceRequest(a.endpoint, 'GET', route, undefined, a.secret, a.controller.signal);
        if (a.controller.signal.aborted) return;
        const result = pairStatusSchema.parse(response.data);
        if (result.deviceId !== v.deviceId || result.requestId !== v.requestId) throw new Error('配对响应身份不匹配');
        if (result.state === 'pending') continue;
        if (result.state === 'rejected' || result.state === 'expired') { v.state = result.state; return; }
        if (result.state !== 'approved' || result.pairingId !== v.requestId) throw new Error('设备配对结果无效');
        if (Date.now() >= v.expiresAt) break;
        const protectedSecret = this.protect(a.secret);
        if (a.controller.signal.aborted) return;
        const peer: Peer = { secret: a.secret, protectedSecret, nextAttempt: 0, failures: 0,
          view: { ...a.endpoint, pairingId: v.requestId, pairedAt: Date.now(), paused: false,
            connected: false, lastSyncAt: null, lastError: null, syncedPackets: 0, lastBytes: 0 } };
        this.peers.set(v.deviceId, peer);
        try { this.persist(); } catch (e) { this.peers.delete(v.deviceId); throw e; }
        v.state = 'approved'; return;
      }
      if (!a.controller.signal.aborted) v.state = 'expired';
    } catch (e) {
      if (a.controller.signal.aborted) return;
      v.state = Date.now() >= v.expiresAt ? 'expired' : 'failed'; v.error = safeError(e);
    } finally {
      // Pending keys never leave this owner and are removed after cancellation/denial/timeout.
      if (v.state !== 'approved' && this.endpointAllowed(a.endpoint.address)) {
        const route = `/folo/v1/pairings/${v.requestId}?pcId=${this.pcId}`;
        try { await deviceRequest(a.endpoint, 'DELETE', route, undefined, a.secret); } catch { /* device also expires after 120 s */ }
      }
      a.secret = '';
    }
  }

  pause(deviceId: string, paused: boolean) {
    const p = this.peers.get(deviceId); if (!p) throw new Error('配对设备不存在');
    const old = p.view.paused; p.view.paused = paused;
    try { this.persist(); } catch (e) { p.view.paused = old; throw e; }
    if (paused) { this.inflight.get(deviceId)?.abort(); p.view.connected = false; }
    p.nextAttempt = 0;
    return this.status();
  }

  async unpair(deviceId: string) {
    const p = this.peers.get(deviceId); if (!p) throw new Error('配对设备不存在');
    this.inflight.get(deviceId)?.abort();
    this.peers.delete(deviceId);
    try { this.persist(); } catch (e) { this.peers.set(deviceId, p); throw e; }
    // Local revocation is immediate and cannot be undone by a late ACK.
    let remoteRevoked = false;
    try {
      if (this.endpointAllowed(p.view.address)) {
        const endpoint = { ...p.view };
        const nonce = await this.challenge(p, endpoint);
        const body = { protocol: LAN_PROTOCOL, version: LAN_VERSION, type: 'pair.revoke', pcId: this.pcId,
          deviceId, pairingId: p.view.pairingId, nonce, packetId: randomUUID() };
        const result = await deviceRequest(endpoint, 'POST', '/folo/v1/unpair', body, p.secret);
        remoteRevoked = result.data?.protocol === LAN_PROTOCOL && result.data?.version === LAN_VERSION && result.data?.type === 'pair.revoked' && result.data?.deviceId === deviceId && result.data?.pairingId === p.view.pairingId && result.data?.packetId === body.packetId;
      }
    } catch { /* offline device: delete the PC pairing on the device manually */ }
    return { remoteRevoked, localRevoked: true };
  }

  private async challenge(p: Peer, endpoint: { address: string; port: number }, signal?: AbortSignal) {
    const requestNonce = randomBytes(16).toString('hex');
    const route = `/folo/v1/challenge?pairingId=${p.view.pairingId}&pcId=${this.pcId}&requestNonce=${requestNonce}`;
    const result = await deviceRequest(endpoint, 'GET', route, undefined, p.secret, signal);
    const c = z.object({ ...wireBase, type: z.literal('sync.challenge'), deviceId: idSchema, pairingId: z.uuid(),
      requestNonce: z.string().regex(/^[a-f0-9]{32}$/), nonce: z.string().regex(/^[a-f0-9]{64}$/), validForMs: z.number().int().min(1000).max(15000) }).parse(result.data);
    if (c.deviceId !== p.view.deviceId || c.pairingId !== p.view.pairingId || c.requestNonce !== requestNonce) throw new Error('设备身份或挑战请求不匹配');
    return c.nonce;
  }

  async syncOnce() {
    if (this.stopped || !this.settings.enabled || this.storageError) return;
    const due = [...this.peers.values()].filter(p => !p.view.paused && p.nextAttempt <= Date.now() && !this.inflight.has(p.view.deviceId));
    if (!due.length) return;
    const snapshot = this.projection();
    await Promise.all(due.map(async p => {
      const id = p.view.deviceId, controller = new AbortController(); this.inflight.set(id, controller);
      try {
        const endpoint = { ...p.view };
        if (!this.endpointAllowed(endpoint.address)) throw new Error('设备已不在当前局域网，请重新扫描');
        const nonce = await this.challenge(p, endpoint, controller.signal);
        if (controller.signal.aborted || this.peers.get(id) !== p || p.view.paused || !this.settings.enabled) return;
        const body = { protocol: LAN_PROTOCOL, version: LAN_VERSION, type: 'sync.snapshot', pcId: this.pcId,
          deviceId: id, pairingId: p.view.pairingId, packetId: randomUUID(), nonce,
          sentAt: Date.now(), expiresInMs: Math.max(15000, this.settings.intervalMs * 3), snapshot };
        const bytes = Buffer.byteLength(JSON.stringify(body));
        if (bytes > LAN_MAX_BYTES) throw new Error('同步报文超过 16 KiB');
        const response = await deviceRequest(endpoint, 'POST', '/folo/v1/sync', body, p.secret, controller.signal);
        const ack = z.object({ ...wireBase, type: z.literal('sync.ack'), deviceId: idSchema,
          pairingId: z.uuid(), packetId: z.uuid(), accepted: z.literal(true) }).parse(response.data);
        if (ack.packetId !== body.packetId || ack.deviceId !== id || ack.pairingId !== p.view.pairingId) throw new Error('设备确认与当前报文不匹配');
        if (controller.signal.aborted || this.peers.get(id) !== p || !this.settings.enabled || p.view.paused) return;
        Object.assign(p.view, { connected: true, lastSyncAt: Date.now(), lastError: null, syncedPackets: p.view.syncedPackets + 1, lastBytes: bytes });
        p.failures = 0; p.nextAttempt = Date.now() + this.settings.intervalMs;
      } catch (e) {
        p.view.connected = false;
        if (!controller.signal.aborted) { p.view.lastError = safeError(e); p.failures++; }
        p.nextAttempt = Date.now() + Math.min(30000, this.settings.intervalMs * 2 ** Math.min(p.failures, 4));
      } finally { this.inflight.delete(id); }
    }));
  }

  async close() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    for (const c of this.inflight.values()) c.abort();
    for (const id of this.attempts.keys()) this.cancel(id);
    for (const socket of this.scanSockets) closeSocket(socket);
    await Promise.allSettled([this.scanJob, this.syncJob, ...this.pairJobs]);
  }
}
