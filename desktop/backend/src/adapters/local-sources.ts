import Database from 'better-sqlite3';
import { readdirSync, existsSync, statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import TOML from '@iarna/toml';
import { createHash } from 'node:crypto';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { Store } from '../database/store';
import { origin,parseRecord } from '../parsers/rollout';
import { contained, redact, safeError } from '../core/security';
export class LocalSources {
  timer?: NodeJS.Timeout;
  health: Record<string,any>={};
  importing=false;stopped=false;
  rolloutSessions=new Set<string>();
  turnsImported=false;
  constructor(public home:string,public store:Store) {}
  databases() {
    const found:Record<string,string>={};
    for(const dir of [this.home,path.join(this.home,'sqlite')]) { try { for(const e of readdirSync(dir,{withFileTypes:true})) {const p=path.join(dir,e.name);if(e.isFile()&&/\.(sqlite|db)$/.test(e.name)&&!/(auth|cookie|credential|secret)/i.test(e.name)&&contained(this.home,p))found[path.relative(this.home,p).replaceAll('\\','/')]=p;} }catch{} }
    return found;
  }
  query<T=any>(name:string, action:(db:Database.Database)=>T):T {
    const file=this.databases()[name];if(!file)throw new Error('数据源不存在');
    const db=new Database(file,{readonly:true,fileMustExist:true,timeout:750});db.pragma('query_only = ON');
    try{return action(db);}finally{db.close();}
  }
  catalog() {
    return Object.entries(this.databases()).map(([name,file])=>{
      try{return this.query(name,db=>({name,bytes:statSync(file).size,tables:(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%fts%' ORDER BY name").all() as any[]).map(t=>({name:t.name,columns:db.prepare(`PRAGMA table_info(${quote(t.name)})`).all()}))}));}
      catch(e){return {name,error:safeError(e),tables:[]};}
    });
  }
  rows(name:string,table:string,limit=30,offset=0,sessionId?:string,search?:string) {
    return this.query(name,db=>{
      if(!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table))throw new Error('数据表不存在');
      const columns=(db.prepare(`PRAGMA table_info(${quote(table)})`).all() as any[]).map(c=>c.name as string);
      const clauses:string[]=[],args:any[]=[];
      if(columns.includes('item_type'))clauses.push("item_type!='reasoning'");
      if(sessionId&&columns.includes('thread_id')){clauses.push('thread_id=?');args.push(sessionId);}
      // Search uses a bounded recent window; it cannot freeze ingestion on large log tables.
      const where=clauses.length?' WHERE '+clauses.join(' AND '):'';
      const order=columns.find(c=>['created_at_ms','updated_at_ms','timestamp','ts','updated_at','id'].includes(c));
      const count=(db.prepare(`SELECT count(*) n FROM ${quote(table)}${where}`).get(...args) as any).n;
      let rows=db.prepare(`SELECT * FROM ${quote(table)}${where}${order?' ORDER BY '+quote(order)+' DESC':''} LIMIT ? OFFSET ?`).all(...args,search?Math.max(100,limit):limit,offset) as any[];
      if(search)rows=rows.filter(r=>JSON.stringify(r).toLowerCase().includes(search.toLowerCase())).slice(0,limit);
      let clipped=0;
      rows=rows.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>{if(typeof v==='string'&&v.length>64000){clipped++;return [k,String(redact(v)).slice(0,64000)+'\n[字段已截断]'];}return[k,v];})));
      return redact({rows,total:count,limit,offset,columns,clippedFields:clipped,searchScope:search?'recent_100_rows_window':undefined});
    });
  }
  refresh() {
    const files=this.databases();const state=Object.keys(files).filter(n=>/^state_\d+\.sqlite$/.test(n)).sort().at(-1);
    if(!state)return;
    try {
      const titles=new Map<string,string>();
      for(const name of Object.keys(files).filter(n=>/sqlite\/codex(?:-dev)?\.db$/.test(n))) try {this.query(name,db=>{for(const r of db.prepare('SELECT thread_id,display_title FROM local_thread_catalog').all() as any[])if(r.display_title)titles.set(r.thread_id,r.display_title);});}catch{}
      const rows=this.query(state,db=>db.prepare('SELECT * FROM threads').all() as any[]);
      this.rolloutSessions=new Set(rows.filter(r=>r.rollout_path&&existsSync(r.rollout_path)&&contained(this.home,r.rollout_path)).map(r=>r.id));
      this.store.db.transaction(()=>{for(const r of rows) {
        const existing=this.store.getSession(r.id);const update=r.updated_at_ms || r.updated_at*1000;
        this.store.saveSession({id:r.id,title:(titles.get(r.id)||r.name||r.title||r.id).slice(0,200),cwd:r.cwd,project:path.basename(r.cwd||''),origin:origin(r.source,r.originator),rawSource:r.source,originator:r.originator,createdAt:r.created_at_ms||r.created_at*1000,updatedAt:Math.max(update,existing?.updatedAt||0),model:r.model||existing?.model,provider:r.model_provider,archived:Boolean(r.archived),approvalPolicy:r.approval_mode,sandbox:r.sandbox_policy,reasoningEffort:r.reasoning_effort,recordedTokens:r.tokens_used,gitBranch:r.git_branch,projectId:r.project_id,agentRole:r.agent_role,parentId:r.attached_thread_parent_id,cliVersion:r.cli_version});
      }})();this.health.state={ok:true,count:rows.length,at:Date.now()};
      this.refreshTurns();void this.importHistory();
    } catch(e){this.health.state={ok:false,error:safeError(e),at:Date.now()};}
  }
  refreshTurns() {
    try {const rows=this.query('thread_history_1.sqlite',db=>db.prepare(this.turnsImported?'SELECT t.* FROM thread_turns t WHERE t.rowid=(SELECT x.rowid FROM thread_turns x WHERE x.thread_id=t.thread_id ORDER BY x.started_at DESC,x.rowid DESC LIMIT 1)':'SELECT * FROM thread_turns ORDER BY started_at').all() as any[]);
      this.store.db.transaction(()=>{for(const r of rows) {
        const session=this.store.getSession(r.thread_id);if(!session)continue;
        const timestamp=(r.completed_at||r.started_at)*1000;
        const status=({inProgress:'RUNNING',completed:'COMPLETED',failed:'FAILED',interrupted:'INTERRUPTED'} as any)[r.status]||'UNKNOWN';
        if(timestamp>=session.updatedAt || session.status==='UNKNOWN'&&session.statusBasis!=='stale_activity')this.store.saveSession({id:r.thread_id,status,statusBasis:'local_db_latest_turn',turnId:r.turn_id,updatedAt:Math.max(session.updatedAt,timestamp)});
        this.store.db.prepare(`INSERT INTO turns VALUES(?,?,?,?,?,?) ON CONFLICT(session_id,id) DO UPDATE SET started_at=excluded.started_at,completed_at=excluded.completed_at,status=excluded.status,data=excluded.data`).run(r.turn_id,r.thread_id,r.started_at*1000,r.completed_at?r.completed_at*1000:null,status,JSON.stringify({durationMs:r.duration_ms,source:'local_db'}));
      }})();this.turnsImported=true;this.health.history={ok:true,at:Date.now()};
    }catch(e){this.health.history={ok:false,error:safeError(e),at:Date.now()};}
  }
  async importHistory() {
    if(this.importing||this.stopped)return;this.importing=true;
    try {
      const sourceId='history-import';const checkpoint=this.store.db.prepare('SELECT data FROM sources WHERE id=?').get(sourceId) as any;
      let after=checkpoint?JSON.parse(checkpoint.data).after||0:0;
      while(!this.stopped){
        const rows=this.query('thread_history_1.sqlite',db=>db.prepare("SELECT rowid rid,* FROM thread_items WHERE rowid>? AND item_type!='reasoning' ORDER BY rowid LIMIT 120").all(after) as any[]);
        if(!rows.length)break;
        const events:any[]=[];
        for(const r of rows){
          after=r.rid;
          // JSONL is authoritative for sessions that retain a rollout; avoid cross-source double counting.
          const hasRollout=this.store.db.prepare("SELECT 1 FROM events WHERE session_id=? AND source='rollout' LIMIT 1").get(r.thread_id);
          if(hasRollout||this.rolloutSessions.has(r.thread_id))continue;
          try{
            const item=JSON.parse(r.item_json);const ctx={sessionId:r.thread_id,turnId:r.turn_id};const timestamp=r.created_at_ms||r.completed_at_ms||r.started_at_ms||0;
            const record=['userMessage','agentMessage'].includes(r.item_type)?{timestamp,type:'response_item',payload:{type:'message',id:r.item_id,role:r.item_type==='userMessage'?'user':'assistant',content:[{type:'text',text:item.text||''}],phase:item.phase}}:{timestamp,type:'event_msg',payload:{type:'item_completed',turn_id:r.turn_id,item,started_at_ms:r.started_at_ms,completed_at_ms:r.completed_at_ms}};
            const parsed=parseRecord(record,ctx,createHash('sha256').update(r.thread_id+':'+r.item_id+':'+r.item_json).digest('hex'));
            for(const e of parsed){e.source='local_db';e.payload.provenance={table:'thread_items',itemId:r.item_id,readOnly:true};events.push(e);}
          }catch(e){this.store.alert('history-item:'+r.item_id,'parse_error',{itemId:r.item_id,message:safeError(e)});}
        }
        this.store.batch(events);
        this.store.db.prepare('INSERT INTO sources VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(sourceId,JSON.stringify({after,at:Date.now()}));
        this.health.historyImport={after,at:Date.now(),state:'importing'};await yieldTurn();
      }
      this.health.historyImport={after,at:Date.now(),state:'ready'};
    }catch(e){this.health.historyImport={state:'error',error:safeError(e)};}finally{this.importing=false;}
  }
  sessionHistory(id:string,limit=100,offset=0) {
    return this.rows('thread_history_1.sqlite','thread_items',limit,offset,id);
  }
  config() { try{return {available:true,value:redact(TOML.parse(readFileSync(path.join(this.home,'config.toml'),'utf8')))};}catch(e){return {available:false,error:safeError(e)};} }
  inventory() {
    const skills:any[]=[],plugins:any[]=[],automations:any[]=[];
    const walk=(dir:string,depth=0)=>{if(depth>10)return;try{for(const e of readdirSync(dir,{withFileTypes:true})){
      if(e.isSymbolicLink()||['node_modules','.git','browser','cache'].includes(e.name)&&depth>2)continue;const file=path.join(dir,e.name);
      if(e.isDirectory())walk(file,depth+1);
      else if(e.name==='SKILL.md'){const text=readFileSync(file,'utf8').slice(0,10000);skills.push({name:text.match(/^name:\s*(.+)$/m)?.[1]||path.basename(dir),description:text.match(/^description:\s*(.+)$/m)?.[1]||'',path:file});}
      else if(e.name==='plugin.json'&&dir.endsWith('.codex-plugin'))try{plugins.push({path:file,manifest:JSON.parse(readFileSync(file,'utf8'))});}catch{}
    }}catch{}};
    walk(path.join(this.home,'skills'));walk(path.join(this.home,'plugins'));
    try{for(const e of readdirSync(path.join(this.home,'automations'),{withFileTypes:true}))if(e.isDirectory())try{automations.push(TOML.parse(readFileSync(path.join(this.home,'automations',e.name,'automation.toml'),'utf8')));}catch{}}catch{}
    return redact({skills,plugins,automations,note:'磁盘中已安装或已保存的记录，不证明当前会话启用或授权'});
  }
  start(){this.refresh();this.timer=setInterval(()=>this.refresh(),5000);}
  async close(){this.stopped=true;if(this.timer)clearInterval(this.timer);while(this.importing)await new Promise(r=>setTimeout(r,20));}
}
function quote(name:string){return '"'+name.replaceAll('"','""')+'"';}
