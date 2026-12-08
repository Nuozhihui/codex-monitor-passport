import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
const base=process.env.MONITOR_URL||'http://127.0.0.1:3210';
const boot=await(await fetch(base+'/api/v1/bootstrap',{headers:{'x-monitor-client':'1'}})).json() as any;assert.equal(boot.ok,true);const headers={Authorization:'Bearer '+boot.data.accessKey};
const paths=['/system/status','/snapshot','/system/resources','/codex/detect','/codex/config','/sessions','/events','/commands','/files','/usage/summary','/processes','/alerts','/settings','/sources','/databases','/inventory','/capabilities','/protocol','/query?resource=snapshot','/handhelds','/handhelds/preview','/handhelds/protocol'];
const results:any[]=[];
for(const p of paths){const start=Date.now();const r=await fetch(base+'/api/v1'+p,{headers});const v=await r.json() as any;assert.equal(r.status,200,p);assert.equal(v.ok,true,p);assert.equal(v.protocolVersion,'1.0');results.push({path:p,status:r.status,durationMs:Date.now()-start});}
const call=async(p:string)=>(await(await fetch(base+'/api/v1'+p,{headers})).json() as any).data;
const sessions=await call('/sessions?limit=3');assert.ok(sessions.total>0,'真实环境应发现已有会话');const id=sessions.rows[0].id;
for(const p of [`/sessions/${id}`,`/sessions/${id}/events`,`/sessions/${id}/turns`,`/sessions/${id}/files`,`/sessions/${id}/history`,`/git/status?sessionId=${id}`]){const v=await call(p);assert.ok(v,p);results.push({path:p,status:200});}
const status=await call('/system/status'),detection=await call('/codex/detect'),usage=await call('/usage/summary'),commands=await call('/commands?limit=1'),files=await call('/files?limit=1');
const report={timestamp:Date.now(),base,requests:results,observations:{sessions:sessions.total,detection,watcher:status.watcher,historyImport:status.sources.historyImport,commands:commands.total,fileChanges:files.total,usageRecords:usage.coverage.records},limitations:['VS Code 未运行时只能验证其历史会话，不能声称完成双端实时测试。','App Server 实时附加与订阅能力没有据独立列表成功而推断。']};
writeFileSync('data/smoke-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
