import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';

/** Windows CurrentUser DPAPI. Key material is passed via stdin, never argv/logs. */
function dpapi(value: string, decrypt: boolean) {
  const op = decrypt ? 'Unprotect' : 'Protect';
  const script = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $o=[Security.Cryptography.ProtectedData]::${op}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($o))`;
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: value, encoding: 'utf8', windowsHide: true, timeout: 10000, stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}
export function protectSecret(hex: string) {
  if (process.platform === 'win32') return 'dpapi:' + dpapi(Buffer.from(hex, 'hex').toString('base64'), false);
  return 'file-permissions:' + hex;
}
export function unprotectSecret(value: string) {
  if (value.startsWith('dpapi:') && process.platform === 'win32') return Buffer.from(dpapi(value.slice(6), true), 'base64').toString('hex');
  if (value.startsWith('file-permissions:') && process.platform !== 'win32') return value.slice(17);
  throw new Error('配对密钥属于另一操作系统或 Windows 用户');
}
export class HandheldStorage {
  file: string;
  constructor(dir: string) { this.file = path.join(dir, 'handhelds.json'); }
  read(): any | null {
    if (!existsSync(this.file)) return null;
    return JSON.parse(readFileSync(this.file, 'utf8'));
  }
  write(value: unknown) {
    writeFileSync(this.file + '.tmp', JSON.stringify(value, null, 2), { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
  }
}
