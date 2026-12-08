import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { z } from 'zod';
export const settingsSchema = z.object({ codexHome: z.string().min(1).max(1024), watchDirectories: z.array(z.string().min(1).max(1024)).max(12), pollMs: z.number().int().min(1000).max(60000), resourceMs: z.number().int().min(3000).max(60000), staleSeconds: z.number().int().min(30).max(86400), retentionDays: z.number().int().min(1).max(3650), redact: z.literal(true), eventCategories: z.array(z.enum(['session','turn','message','tool','command','file','usage','approval','context','unknown'])).max(20), appServerPath: z.string().max(1024) });
export type Settings = z.infer<typeof settingsSchema>;
export class SettingsStore {
  value: Settings;
  constructor(public dir: string) {
    mkdirSync(dir, { recursive: true });
    const home = process.env.MONITOR_CODEX_HOME || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    let stored = {}; try { stored = JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')); } catch {}
    this.value = settingsSchema.parse({ codexHome: home, watchDirectories: [], pollMs: 2000, resourceMs: 5000, staleSeconds: 180, retentionDays: 90, redact: true, eventCategories: [], appServerPath: '', ...stored, ...(process.env.MONITOR_CODEX_HOME ? { codexHome: home } : {}) });
  }
  save(input: unknown) { const value = settingsSchema.parse(input); if (!existsSync(value.codexHome)) throw new Error('CODEX_HOME 不存在'); const file = path.join(this.dir, 'settings.json'); writeFileSync(file + '.tmp', JSON.stringify(value, null, 2)); renameSync(file + '.tmp', file); this.value = value; return value; }
}
