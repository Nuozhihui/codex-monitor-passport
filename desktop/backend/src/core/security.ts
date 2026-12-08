import { realpathSync } from 'node:fs';
import path from 'node:path';
const secretKey = /password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|authorization|credential|cookie|capability|ownership_token|encrypted_content/i;
export function redact(value: any, key = '', depth = 0): any {
  if (secretKey.test(key)) return '[已脱敏]';
  if (depth > 32) return '[嵌套过深]';
  if (Buffer.isBuffer(value)) return `<binary ${value.length} bytes>`;
  if (Array.isArray(value)) return value.map(v => redact(v, '', depth + 1));
  if (value && typeof value === 'object') {
    const sensitive = typeof value.key === 'string' && secretKey.test(value.key);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sensitive && k === 'value' ? '[已脱敏]' : redact(v, k, depth + 1)]));
  }
  if (typeof value !== 'string') return value;
  if (/^[\[{]/.test(value) && value.length < 2_000_000) { try { return JSON.stringify(redact(JSON.parse(value), '', depth + 1)); } catch {} }
  return value.replace(/\bsk-[\w-]{12,}/g, '[已脱敏]').replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[已脱敏]')
    .replace(/(Bearer\s+)[\w.~+\/-]+/gi, '$1[已脱敏]').replace(/(:\/\/[^/:\s]+:)[^@\s]+@/g, '$1[已脱敏]@')
    .replace(/((?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|passwd|secret|authorization)\s*["']?\s*[:=]\s*["']?)[^\s,"'<>}]+/gi, '$1[已脱敏]');
}
export function contained(root: string, file: string, real = true) {
  try { const r = real ? realpathSync(root) : path.resolve(root); const f = real ? realpathSync(file) : path.resolve(file); const rel = path.relative(r, f); return !rel.startsWith('..') && !path.isAbsolute(rel); } catch { return false; }
}
export function safeError(e: unknown) { return String(redact(e instanceof Error ? e.message : String(e))); }
