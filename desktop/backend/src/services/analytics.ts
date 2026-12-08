import { Store,zeroUsage } from '../database/store';
import type { Usage } from '../../../shared/types/Event';
export function usageSummary(store:Store,from=0,to=Date.now()) {
  const records=store.db.prepare('SELECT session_id,timestamp,delta FROM usage_records WHERE timestamp>=? AND timestamp<=? ORDER BY timestamp').all(from,to) as any[];
  const total=zeroUsage(),daily=new Map<string,Usage>(),sessions=new Map<string,Usage>(),projects=new Map<string,Usage>();
  const metadata=new Map(store.listSessions({limit:100000}).rows.map(s=>[s.id,s]));
  for(const r of records){const v=JSON.parse(r.delta) as Usage;const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(r.timestamp);const project=metadata.get(r.session_id)?.project||'未提供';
    for(const bucket of [total,get(daily,day),get(sessions,r.session_id),get(projects,project)])for(const k of Object.keys(total) as (keyof Usage)[])bucket[k]+=v[k];
  }
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(Date.now());
  const ranking=[...sessions].map(([id,usage])=>({id,title:metadata.get(id)?.title||id,...usage})).sort((a,b)=>b.total-a.total);
  return {total,today:daily.get(today)||zeroUsage(),daily:[...daily].map(([date,v])=>({date,...v})),sessions:ranking,projects:[...projects].map(([project,v])=>({project,...v})),basis:'JSONL 累计快照的单调增量；缓存和 reasoning 为子集，不能再加到 total；不等于账单',coverage:{records:records.length,sessions:sessions.size,localDbRecordedTokens:metadata.size?true:false},toolCalls:(store.db.prepare("SELECT count(*) n FROM events WHERE category='tool' AND event_type IN ('tool.called','tool.completed') AND timestamp BETWEEN ? AND ?").get(from,to) as any).n};
}
function get(map:Map<string,Usage>,id:string){if(!map.has(id))map.set(id,zeroUsage());return map.get(id)!;}
