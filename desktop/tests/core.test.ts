import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,mkdirSync,writeFileSync,appendFileSync,readFileSync,renameSync,rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { Store } from '../backend/src/database/store';
import { parseRecord,origin,type ParseContext } from '../backend/src/parsers/rollout';
import { redact,contained } from '../backend/src/core/security';
import { RolloutWatcher } from '../backend/src/adapters/rollout-watcher';
import { SettingsStore } from '../backend/src/core/settings';
import { usageSummary } from '../backend/src/services/analytics';
import { buildServer } from '../backend/src/api/server';
import { Monitor } from '../backend/src/core/monitor';
import { WebSocket } from 'ws';
const temp=()=>mkdtempSync(path.join(os.tmpdir(),'codex-monitor-test-'));
function record(type:string,payload:any,timestamp=1700000000000){return{timestamp,type,payload};}
function parse(r:any,ctx:ParseContext){return parseRecord(r,ctx,createHash('sha256').update(JSON.stringify(r)).digest('hex'));}
test('Desktop evidence overrides misleading vscode source; no hidden reasoning ingestion',()=>{
  assert.equal(origin('vscode','Codex Desktop'),'Desktop');assert.equal(origin('vscode','codex_vscode'),'VS Code');assert.equal(origin('cli','codex_cli_rs'),'CLI');
  const ctx:ParseContext={sessionId:'s'};assert.deepEqual(parse(record('response_item',{type:'reasoning',summary:[{text:'not for UI'}],encrypted_content:'secret'}),ctx),[]);
  const e=parse(record('response_item',{type:'message',role:'assistant',content:[{type:'output_text',text:'hello'}]}),ctx);assert.equal(e[0].payload.text,'hello');
  assert.deepEqual(parse(record('event_msg',{type:'item_completed',item:{type:'Reasoning',id:'hidden',summary_text:['private']}}),ctx),[]);
  const command=parse(record('event_msg',{type:'item_completed',item:{type:'CommandExecution',id:'cmd',command:['echo','hello'],aggregated_output:'hello',exit_code:0,duration:{secs:1,nanos:0},status:'completed'}}),ctx)[0];assert.equal(command.category,'command');assert.equal(command.payload.exitCode,0);assert.equal(command.payload.durationMs,1000);
  const file=parse(record('event_msg',{type:'item_completed',item:{type:'FileChange',id:'file',changes:{'new.txt':{type:'add',content:'hello\nworld'}},status:'completed'}}),ctx)[0];assert.equal(file.payload.applied,true);assert.equal(file.payload.added,2);
  const delta=parse(record('event_msg',{type:'exec_command_output_delta',call_id:'cmd',chunk:'live output',stream:'stdout'}),ctx)[0];assert.equal(delta.eventType,'command.output');assert.equal(delta.payload.stream,'stdout');
});
test('cumulative usage: repeated snapshots and legacy format do not double count',()=>{
  const dir=temp(),store=new Store(dir),ctx:ParseContext={sessionId:'s',turnId:'t'};
  try{
    const r=record('token_usage_record',{response_id:'r1',thread_token_usage:{input_tokens:100,cached_input_tokens:60,output_tokens:20,total_tokens:120},turn_token_usage:{}});
    const events=parse(r,ctx);store.batch(events);store.batch(events);assert.equal(usageSummary(store).total.total,120);
    assert.equal(parse(record('event_msg',{type:'token_count',info:{total_token_usage:{total_tokens:120}}}),ctx).length,0);
    store.batch(parse(record('token_usage_record',{response_id:'r2',thread_token_usage:{input_tokens:90,output_tokens:10,total_tokens:100}},1700000001000),ctx));assert.equal(usageSummary(store).total.total,120);
    store.batch(parse(record('token_usage_record',{response_id:'r3',thread_token_usage:{input_tokens:150,output_tokens:30,total_tokens:180}},1700000002000),ctx));assert.equal(usageSummary(store).total.total,180);
  }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
test('malformed JSONL, UTF-8 split writes, restart, truncate and rename recover exactly once',async()=>{
  const dir=temp(),home=path.join(dir,'home');mkdirSync(path.join(home,'sessions'),{recursive:true});const data=path.join(dir,'data');const store=new Store(data);const settings=new SettingsStore(data).value;settings.codexHome=home;
  const watcher=new RolloutWatcher(store,settings),file=path.join(home,'sessions','test.jsonl');
  const meta=JSON.stringify(record('session_meta',{id:'s',cwd:dir,originator:'Codex Desktop',source:'vscode'}))+'\n';const msg=JSON.stringify(record('response_item',{type:'message',role:'assistant',id:'m1',content:[{type:'text',text:'中文消息'}]}))+'\n';const b=Buffer.from(msg),split=b.indexOf(Buffer.from('中文'))+1;
  try{
    writeFileSync(file,meta);appendFileSync(file,b.subarray(0,split));await watcher.read(file);assert.equal(store.events({}).total,1);
    appendFileSync(file,b.subarray(split));await watcher.read(file);assert.equal(store.events({category:'message'}).rows[0].payload.text,'中文消息');
    appendFileSync(file,'{bad json}\n');await watcher.read(file);assert.equal(watcher.state.errors,1);
    const restart=new RolloutWatcher(store,settings);await restart.read(file);assert.equal(store.events({category:'message'}).total,1);
    writeFileSync(file,meta+msg);await restart.read(file);assert.equal(store.events({category:'message'}).total,1);
    const renamed=path.join(home,'sessions','renamed.jsonl');renameSync(file,renamed);await restart.read(renamed);assert.equal(store.events({category:'message'}).total,1);
    assert.equal(store.getSession('s')?.origin,'Desktop');
  }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
test('redaction covers nested JSON, auth tokens, key/value rows; paths stay in scope',()=>{
  const secret='sk-abcdefghijklmnop';const v=redact({api_key:secret,token_usage:120,output:`Bearer abcdefg token? password=foo ${secret}`,row:{key:'access_token',value:'abcdef'},encoded:JSON.stringify({refresh_token:'secret'})});
  assert.equal(v.token_usage,120);assert.ok(!JSON.stringify(v).includes(secret));assert.ok(!JSON.stringify(v).includes('abcdef'));assert.ok(!JSON.stringify(v).includes('password=foo'));
  assert.equal(contained('C:/project','C:/project-evil/file',false),false);assert.equal(contained('C:/project','C:/project/sub/file',false),true);
});
test('live watcher discovers two parallel new sessions and appends without restarting',async()=>{
  const dir=temp(),home=path.join(dir,'home');mkdirSync(path.join(home,'sessions'),{recursive:true});const data=path.join(dir,'data'),store=new Store(data),settings=new SettingsStore(data).value;settings.codexHome=home;settings.pollMs=1000;
  const watcher=new RolloutWatcher(store,settings);
  const waitFor=async(check:()=>boolean)=>{const end=Date.now()+5000;while(!check()){if(Date.now()>end)throw new Error('live watcher timeout');await new Promise(r=>setTimeout(r,30));}};
  try{await watcher.start();
    for(const id of ['one','two'])writeFileSync(path.join(home,'sessions',id+'.jsonl'),JSON.stringify(record('session_meta',{id,cwd:dir,source:'cli',originator:'codex_cli_rs'}))+'\n'+JSON.stringify(record('event_msg',{type:'task_started',turn_id:'t-'+id}))+'\n');
    await waitFor(()=>store.listSessions().total===2);assert.equal(store.getSession('one')?.status,'RUNNING');assert.equal(store.getSession('two')?.status,'RUNNING');
    appendFileSync(path.join(home,'sessions','one.jsonl'),JSON.stringify(record('event_msg',{type:'task_complete',turn_id:'t-one'},1700000001000))+'\n');
    await waitFor(()=>store.getSession('one')?.status==='COMPLETED');assert.equal(store.getSession('two')?.status,'RUNNING');
  }finally{await watcher.close();store.close();rmSync(dir,{recursive:true,force:true});}
});
test('stale running task becomes UNKNOWN and never inferred completed',()=>{
  const dir=temp(),m=new Monitor(path.resolve(''),dir);try{m.store.saveSession({id:'old',status:'RUNNING',updatedAt:Date.now()-600000});m.maintenance();assert.equal(m.store.getSession('old')?.status,'UNKNOWN');assert.equal(m.store.getSession('old')?.statusBasis,'stale_activity');}finally{m.store.close();rmSync(dir,{recursive:true,force:true});}
});
test('streamed command output accumulates and retains command metadata',()=>{
  const dir=temp(),store=new Store(dir),ctx:ParseContext={sessionId:'s',turnId:'t'};
  try{store.batch(parse(record('event_msg',{type:'exec_command_begin',call_id:'cmd',command:['echo','hi'],cwd:dir}),ctx));store.batch(parse(record('event_msg',{type:'exec_command_output_delta',call_id:'cmd',chunk:'hello ',stream:'stdout'},1700000000001),ctx));store.batch(parse(record('event_msg',{type:'exec_command_output_delta',call_id:'cmd',chunk:'world',stream:'stdout'},1700000000002),ctx));const command=store.projections('commands').rows[0];assert.equal(command.payload.command,'echo hi');assert.equal(command.payload.output,'hello world');}finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
test('HTTP authentication, hostile Origin/Host, validation, websocket replay and resync',{timeout:20000},async(t)=>{
  const dir=temp(),root=path.resolve('');const m=new Monitor(root,dir);(m as any).watcher={state:{}};(m as any).sources={health:{}};(m as any).system={latest:{processes:[]}};
  const port=33219,app=await buildServer(m,port);await app.listen({host:'127.0.0.1',port});const base=`http://127.0.0.1:${port}`;
  try{
    assert.equal((await fetch(base+'/api/v1/system/status')).status,401);
    assert.equal((await fetch(base+'/api/v1/bootstrap')).status,403);
    assert.equal((await fetch(base+'/api/v1/bootstrap',{headers:{'x-monitor-client':'1',Origin:'https://evil.example'}})).status,403);
    const boot=await (await fetch(base+'/api/v1/bootstrap',{headers:{'x-monitor-client':'1'}})).json() as any;const key=boot.data.accessKey;assert.match(key,/^[a-f0-9]{64}$/);
    const headers={Authorization:'Bearer '+key};assert.equal((await fetch(base+'/api/v1/events?limit=-1',{headers})).status,400);assert.equal((await fetch(base+'/api/v1/system/status',{headers})).status,200);
    t.diagnostic('HTTP guards verified');
    const bad=await app.inject({method:'GET',url:'/api/v1/system/status',headers:{host:'evil.example',...headers}});assert.equal(bad.statusCode,403);
    const e={id:randomUUID(),source:'rollout' as const,timestamp:Date.now(),category:'message',eventType:'message.final',payload:{text:'recover me'},parserVersion:1};m.store.batch([e]);
    const messages:any[]=[];const ws=new WebSocket(`ws://127.0.0.1:${port}/ws?after=0`,['codex-monitor',key],{origin:base});
    await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('websocket replay timeout')),4000);ws.on('message',b=>{const v=JSON.parse(b.toString());messages.push(v);if(v.meta?.type==='event'){clearTimeout(timer);resolve();}});ws.on('error',reject);});
    assert.equal(messages.find(v=>v.meta.type==='event').data.id,e.id);t.diagnostic('WS replay verified');ws.close();await new Promise<void>(r=>ws.on('close',()=>r()));t.diagnostic('WS closed');
    const resync=new WebSocket(`ws://127.0.0.1:${port}/ws?after=999999`,['codex-monitor',key],{origin:base});
    await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('resync timeout')),3000);resync.on('message',b=>{const v=JSON.parse(b.toString());if(v.meta?.type==='resync.required'){clearTimeout(timer);assert.equal(v.data.reason,'cursor_outside_retained_window');resolve();}});resync.on('error',reject);});resync.close();await new Promise<void>(r=>resync.on('close',()=>r()));
    const invalid=new WebSocket(`ws://127.0.0.1:${port}/ws`,['codex-monitor','wrong'],{origin:base});await new Promise<void>((resolve,reject)=>{invalid.on('unexpected-response',(_,response)=>{assert.equal(response.statusCode,401);response.socket.destroy();resolve();});invalid.on('open',()=>reject(new Error('unauthenticated ws opened')));});
    t.diagnostic('unauthorized WS rejected');
  }finally{t.diagnostic('closing server');await app.close();m.store.close();rmSync(dir,{recursive:true,force:true});}
});
