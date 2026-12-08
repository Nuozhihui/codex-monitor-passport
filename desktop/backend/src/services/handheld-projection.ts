import { LAN_MAX_BYTES } from '../../../shared/types/Handheld';
import type { LanSettings } from '../../../shared/types/Handheld';
import type { MonitorEvent, Status } from '../../../shared/types/Event';
import type { Monitor } from '../core/monitor';
import { redact } from '../core/security';

const clip = (value: unknown, length: number) => Array.from(String(value ?? '')).slice(0, length).join('');

export function handheldSnapshot(m: Monitor, settings: LanSettings) {
  // Session metadata can be newer than a turn's start without providing any new
  // status evidence. Do not let that timestamp hide a real running turn.
  type Turn = { session_id: string; id: string; started_at: number | null; completed_at: number | null; status: Status };
  const turns = new Map<string, Turn>();
  for (const t of m.store.db.prepare('SELECT session_id,id,started_at,completed_at,status FROM turns ORDER BY coalesce(started_at,completed_at) DESC').all() as Turn[]) {
    if (!turns.has(t.session_id)) turns.set(t.session_id, t);
  }
  const lifecycle = new Map<string, MonitorEvent>();
  const rows = m.store.db.prepare(`SELECT session_id,data FROM (
    SELECT session_id,data,row_number() OVER (PARTITION BY session_id ORDER BY timestamp DESC,sequence DESC) rank
    FROM events WHERE category IN ('turn','approval') AND session_id IS NOT NULL
  ) WHERE rank=1`).all() as { session_id: string; data: string }[];
  for (const r of rows) lifecycle.set(r.session_id, JSON.parse(r.data));
  const valid = (value?: string): value is Status => ['IDLE','RUNNING','WAITING','COMPLETED','FAILED','INTERRUPTED','UNKNOWN'].includes(value || '');
  const all = m.store.listSessions({ limit: 100000 }).rows.map(s => {
    const turn = turns.get(s.id), event = lifecycle.get(s.id);
    const useEvent = valid(event?.status) && (!turn || event!.timestamp >= (turn.completed_at || turn.started_at || 0));
    const rawStatus = useEvent ? event!.status! : valid(turn?.status) ? turn!.status : s.status;
    const ageMs = Math.max(0, Date.now() - s.updatedAt), stale = ageMs > m.settings.value.staleSeconds * 1000;
    const status = stale && ['RUNNING','WAITING'].includes(rawStatus) ? 'UNKNOWN' : rawStatus;
    return { ...s, status, rawStatus, stale, ageMs, currentTurn: turn,
      turnId: useEvent ? event!.turnId || turn?.id || s.turnId : turn?.id || s.turnId,
      statusBasis: useEvent ? event!.eventType : turn ? 'local_db_latest_turn' : s.statusBasis };
  });
  const ranked = [...all].sort((a, b) => Number(['RUNNING', 'WAITING'].includes(b.status)) - Number(['RUNNING', 'WAITING'].includes(a.status)) || b.updatedAt - a.updatedAt);
  const fixed = settings.sessionId ? all.find(s => s.id === settings.sessionId) : undefined;
  const chosen = settings.sessionId ? fixed ? [fixed] : [] : ranked.slice(0, settings.taskLimit);
  const tasks = chosen.map(s => {
    const events = m.store.events({ sessionId: s.id, ...(s.turnId ? { turnId: s.turnId } : {}), limit: 40 }).rows;
    const message = m.store.events({ sessionId: s.id, ...(s.turnId ? { turnId: s.turnId } : {}), category: 'message', limit: 40 }).rows.find(e => e.payload.role === 'assistant');
    const tool = events.find(e => e.category === 'command' || e.category === 'tool');
    const turn = s.currentTurn?.id === s.turnId ? s.currentTurn : undefined;
    const usage = m.store.db.prepare('SELECT total FROM usage_watermarks WHERE session_id=?').get(s.id) as any;
    return {
      id: s.id, title: settings.includeText ? clip(s.title, 100) : 'Codex ' + s.id.slice(0, 8),
      status: s.status, rawStatus: s.rawStatus, statusBasis: s.statusBasis || null, updatedAt: s.updatedAt,
      ageSeconds: Math.floor(s.ageMs / 1000), stale: s.stale, turnId: s.turnId || null,
      model: s.model ? clip(s.model, 100) : null, reasoningEffort: s.reasoningEffort ? clip(s.reasoningEffort, 40) : null,
      progress: settings.includeText ? clip(message?.payload.text, 500) : '',
      tool: tool ? { type: tool.category, name: clip(tool.payload.tool || tool.payload.name || tool.eventType, 80), status: tool.status || null, exitCode: tool.payload.exitCode ?? null } : null,
      elapsedSeconds: turn?.started_at ? Math.max(0, Math.floor(((turn.completed_at || Date.now()) - turn.started_at) / 1000)) : null,
      tokens: s.tokens ?? null, usage: usage ? JSON.parse(usage.total) : null,
    };
  });
  return redact({ generatedAt: Date.now(), sourceSequence: m.store.highWater(),
    counts: { total: all.length, running: all.filter(s => s.status === 'RUNNING').length, waiting: all.filter(s => s.status === 'WAITING').length },
    selectionMissing: Boolean(settings.sessionId && !fixed), tasks,
    privacy: { includeText: settings.includeText, includePaths: false, includeOutputs: false },
  });
}
/** Leave 1 KiB for the fixed wire envelope; never split UTF-8 serialized bytes. */
export function limitSnapshot(snapshot: ReturnType<typeof handheldSnapshot>) {
  const value = structuredClone(snapshot);
  const size = () => Buffer.byteLength(JSON.stringify(value));
  if (size() > LAN_MAX_BYTES - 1024) {
    value.truncated = true;
    for (const t of value.tasks) { t.progress = clip(t.progress, 120); t.title = clip(t.title, 60); }
    while (size() > LAN_MAX_BYTES - 1024 && value.tasks.length > 1) value.tasks.pop();
  }
  if (size() > LAN_MAX_BYTES - 1024) throw new Error('手持端快照超过 16 KiB');
  return value;
}
