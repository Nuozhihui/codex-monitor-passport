import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { MonitorEvent, Session, Usage } from '../../../shared/types/Event';
import { redact } from '../core/security';
export const zeroUsage = (): Usage => ({ input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0, total: 0 });
export class Store {
  db: Database.Database;
  listeners = new Set<(event: MonitorEvent) => void>();
  constructor(public dir: string) {
    mkdirSync(path.join(dir, 'outputs'), { recursive: true });
    this.db = new Database(path.join(dir, 'monitor.sqlite'));
    this.db.pragma('journal_mode = WAL'); this.db.pragma('busy_timeout = 3000'); this.db.pragma('foreign_keys = ON');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_versions(version INTEGER PRIMARY KEY,applied_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,updated_at INTEGER NOT NULL,status TEXT NOT NULL,origin TEXT NOT NULL,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS turns(id TEXT NOT NULL,session_id TEXT NOT NULL,started_at INTEGER,completed_at INTEGER,status TEXT,data TEXT,PRIMARY KEY(session_id,id));
      CREATE TABLE IF NOT EXISTS events(sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,session_id TEXT,turn_id TEXT,timestamp INTEGER NOT NULL,category TEXT NOT NULL,event_type TEXT NOT NULL,source TEXT NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_session_time ON events(session_id,timestamp DESC);
      CREATE INDEX IF NOT EXISTS events_category_time ON events(category,timestamp DESC);
      CREATE INDEX IF NOT EXISTS events_type ON events(event_type,timestamp DESC);
      CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,session_id TEXT,turn_id TEXT,timestamp INTEGER,data TEXT);
      CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY,session_id TEXT,turn_id TEXT,timestamp INTEGER,data TEXT);
      CREATE TABLE IF NOT EXISTS file_changes(id TEXT PRIMARY KEY,session_id TEXT,turn_id TEXT,timestamp INTEGER,data TEXT);
      CREATE TABLE IF NOT EXISTS usage_records(id TEXT PRIMARY KEY,session_id TEXT,turn_id TEXT,timestamp INTEGER,delta TEXT,total TEXT);
      CREATE INDEX IF NOT EXISTS usage_time ON usage_records(timestamp);
      CREATE TABLE IF NOT EXISTS usage_watermarks(session_id TEXT PRIMARY KEY,total TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS system_metrics(timestamp INTEGER PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY,data TEXT);
      CREATE TABLE IF NOT EXISTS alerts(id TEXT PRIMARY KEY,timestamp INTEGER,kind TEXT,data TEXT);
      CREATE TABLE IF NOT EXISTS file_cursors(path TEXT PRIMARY KEY,offset INTEGER NOT NULL,identity TEXT,size INTEGER,head TEXT,context TEXT,updated_at INTEGER);
      CREATE TABLE IF NOT EXISTS output_blobs(id TEXT PRIMARY KEY,bytes INTEGER,preview TEXT);
      INSERT OR IGNORE INTO schema_versions VALUES(1,${Date.now()});
    `);
  }
  getSession(id: string): Session | undefined { const r = this.db.prepare('SELECT data FROM sessions WHERE id=?').get(id) as any; return r ? JSON.parse(r.data) : undefined; }
  saveSession(value: Partial<Session> & { id: string }, live = false) {
    const old = this.getSession(value.id);
    const now = value.updatedAt ?? Date.now();
    const session: Session = redact({ title: value.id, origin: 'Unknown', status: 'UNKNOWN', createdAt: now, updatedAt: now, ...old, ...value });
    if (old && now < old.updatedAt) { session.updatedAt = old.updatedAt; session.status = old.status; session.turnId = old.turnId; }
    this.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,status=excluded.status,origin=excluded.origin,data=excluded.data').run(session.id, session.updatedAt, session.status, session.origin, JSON.stringify(session));
    return session;
  }
  insert(event: MonitorEvent): MonitorEvent | undefined {
    event = JSON.parse(JSON.stringify(redact(event)));
    if (event.payload.output && typeof event.payload.output === 'string' && event.payload.output.length > 64000) {
      const full = event.payload.output; const id = createHash('sha256').update(full).digest('hex');
      writeFileSync(path.join(this.dir, 'outputs', id + '.txt'), full);
      event.payload.output = full.slice(0, 64000); event.payload.outputRef = id; event.payload.outputBytes = Buffer.byteLength(full); event.payload.truncated = true;
      this.db.prepare('INSERT OR IGNORE INTO output_blobs VALUES(?,?,?)').run(id, Buffer.byteLength(full), full.slice(0, 200));
    }
    const inserted = this.db.prepare('INSERT OR IGNORE INTO events(id,session_id,turn_id,timestamp,category,event_type,source,data) VALUES(?,?,?,?,?,?,?,?)').run(event.id,event.sessionId ?? null,event.turnId ?? null,event.timestamp,event.category,event.eventType,event.source,JSON.stringify(event));
    if (!inserted.changes) return;
    event.sequence = Number(inserted.lastInsertRowid);
    const p = event.payload;
    if (event.sessionId) {
      const old = this.getSession(event.sessionId);
      const patch: Partial<Session> & { id: string } = { id: event.sessionId, updatedAt: event.timestamp };
      if (event.turnId) patch.turnId = event.turnId;
      if (event.category === 'session') Object.assign(patch, p.session || {});
      if (event.category === 'context') Object.assign(patch, p.session || {});
      if (event.category === 'turn' || event.category === 'approval') { patch.status = event.status as any; patch.statusBasis = event.eventType; }
      if (event.category === 'message' && p.role === 'user' && (!old?.title || old.title === event.sessionId)) patch.title = String(p.text || '').slice(0, 120);
      if (old?.status === 'UNKNOWN' && ['command','tool','message'].includes(event.category) && event.timestamp >= old.updatedAt && old.statusBasis === 'stale_activity') { patch.status = 'RUNNING'; patch.statusBasis = 'activity_resumed'; }
      this.saveSession(patch);
      if (event.turnId && event.category === 'turn') {
        this.db.prepare(`INSERT INTO turns VALUES(?,?,?,?,?,?) ON CONFLICT(session_id,id) DO UPDATE SET started_at=coalesce(turns.started_at,excluded.started_at),completed_at=coalesce(excluded.completed_at,turns.completed_at),status=excluded.status,data=excluded.data`).run(event.turnId,event.sessionId,event.eventType === 'turn.started' ? event.timestamp : null,event.eventType !== 'turn.started' ? event.timestamp : null,event.status ?? 'UNKNOWN',JSON.stringify(p));
      }
    }
    const table = ({message:'messages',command:'commands',file:'file_changes'} as Record<string,string>)[event.category];
    if (table) {
      const id = event.category === 'file' ? event.id : (event.sessionId + ':' + (event.itemId || event.id));
      const previous = this.db.prepare(`SELECT data FROM ${table} WHERE id=?`).get(id) as any;
      const data = previous ? { ...JSON.parse(previous.data), ...event, payload: { ...JSON.parse(previous.data).payload, ...p } } : event;
      if(previous&&event.eventType==='command.output')data.payload.output=String(JSON.parse(previous.data).payload.output||'')+String(p.output||'');
      this.db.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET timestamp=excluded.timestamp,data=excluded.data`).run(id,event.sessionId ?? null,event.turnId ?? null,event.timestamp,JSON.stringify(data));
    }
    if (event.category === 'usage' && event.sessionId && p.total) {
      const prior = this.db.prepare('SELECT total FROM usage_watermarks WHERE session_id=?').get(event.sessionId) as any;
      const prev: Usage = prior ? JSON.parse(prior.total) : zeroUsage(); const total = zeroUsage(), delta = zeroUsage();
      for (const k of Object.keys(total) as (keyof Usage)[]) { total[k] = Math.max(prev[k], Number(p.total[k]) || 0); delta[k] = Math.max(0, total[k] - prev[k]); }
      this.db.prepare('INSERT INTO usage_watermarks VALUES(?,?) ON CONFLICT(session_id) DO UPDATE SET total=excluded.total').run(event.sessionId,JSON.stringify(total));
      if (Object.values(delta).some(v => v > 0)) this.db.prepare('INSERT INTO usage_records VALUES(?,?,?,?,?,?)').run(event.id,event.sessionId,event.turnId ?? null,event.timestamp,JSON.stringify(delta),JSON.stringify(total));
      const s = this.getSession(event.sessionId); if (s) this.saveSession({ ...s, tokens: total.total });
    }
    return event;
  }
  batch(events: MonitorEvent[], cursor?: Record<string, any>) {
    const fresh: MonitorEvent[] = [];
    this.db.transaction(() => {
      for (const event of events) { const e = this.insert(event); if (e) fresh.push(e); }
      if (cursor) this.db.prepare('INSERT INTO file_cursors VALUES(@path,@offset,@identity,@size,@head,@context,@updated_at) ON CONFLICT(path) DO UPDATE SET offset=excluded.offset,identity=excluded.identity,size=excluded.size,head=excluded.head,context=excluded.context,updated_at=excluded.updated_at').run(cursor);
    })();
    for (const event of fresh) for (const listener of this.listeners) listener(event);
    return fresh.length;
  }
  events(query: Record<string, any> = {}) {
    const where: string[] = [], args: any[] = [];
    for (const [key,col] of Object.entries({sessionId:'session_id',turnId:'turn_id',category:'category',eventType:'event_type',source:'source'})) if (query[key]) { where.push(`${col}=?`); args.push(query[key]); }
    if (query.from) { where.push('timestamp>=?'); args.push(query.from); } if (query.to) { where.push('timestamp<=?'); args.push(query.to); }
    if (query.after !== undefined) { where.push('sequence>?'); args.push(query.after); }
    if (query.search) { where.push('data LIKE ?'); args.push('%' + query.search + '%'); }
    const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const total = (this.db.prepare('SELECT count(*) n FROM events' + clause).get(...args) as any).n;
    const rows = this.db.prepare('SELECT sequence,data FROM events' + clause + ` ORDER BY ${query.after !== undefined ? 'sequence ASC' : 'timestamp DESC,sequence DESC'} LIMIT ? OFFSET ?`).all(...args,query.limit || 100,query.offset || 0) as any[];
    return { rows: rows.map(r => ({...JSON.parse(r.data),sequence:r.sequence})), total, offset: query.offset || 0, limit: query.limit || 100 };
  }
  listSessions(query: Record<string, any> = {}) {
    let rows = (this.db.prepare('SELECT data FROM sessions ORDER BY updated_at DESC').all() as any[]).map(r => JSON.parse(r.data) as Session);
    if (query.search) rows = rows.filter(r => `${r.title} ${r.cwd} ${r.id} ${r.model}`.toLowerCase().includes(query.search.toLowerCase()));
    for (const key of ['status','origin','project']) if (query[key]) rows = rows.filter(r => r[key] === query[key]);
    if (query.archived !== undefined) rows = rows.filter(r => Boolean(r.archived) === (String(query.archived) === 'true'));
    if (query.sort === 'createdAt') rows.sort((a,b) => b.createdAt-a.createdAt);
    return { rows: rows.slice(query.offset || 0,(query.offset || 0)+(query.limit || 50)), total: rows.length, offset: query.offset || 0, limit: query.limit || 50 };
  }
  projections(table: 'commands'|'file_changes'|'messages'|'turns', sessionId?: string, limit = 100, offset = 0) {
    const where = sessionId ? ' WHERE session_id=?' : ''; const args = sessionId ? [sessionId] : [];
    const total = (this.db.prepare(`SELECT count(*) n FROM ${table}${where}`).get(...args) as any).n;
    const rows = this.db.prepare(`SELECT * FROM ${table}${where} ORDER BY ${table==='turns'?'coalesce(completed_at,started_at)':'timestamp'} DESC LIMIT ? OFFSET ?`).all(...args,limit,offset) as any[];
    return { rows: rows.map(r => table === 'turns' ? {...r,data:JSON.parse(r.data || '{}')} : JSON.parse(r.data)), total, limit, offset };
  }
  alert(id: string, kind: string, data: any) { this.db.prepare('INSERT INTO alerts VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET timestamp=excluded.timestamp,data=excluded.data').run(id,Date.now(),kind,JSON.stringify(redact(data))); }
  highWater() { return (this.db.prepare('SELECT coalesce(max(sequence),0) n FROM events').get() as any).n as number; }
  lowWater() { return (this.db.prepare('SELECT coalesce(min(sequence),0) n FROM events').get() as any).n as number; }
  cleanup(days: number) {
    const cutoff=Date.now()-days*86400000;
    this.db.transaction(()=>{ for (const t of ['events','messages','commands','file_changes','usage_records','system_metrics','alerts']) this.db.prepare(`DELETE FROM ${t} WHERE timestamp<?`).run(cutoff); })();
  }
  close() { this.db.close(); }
}
