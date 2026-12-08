import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { existsSync,readFileSync,writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes,randomUUID,timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Envelope,MonitorEvent } from '../../../shared/types/Event';
import { Monitor } from '../core/monitor';
import { redact,safeError } from '../core/security';
import { usageSummary } from '../services/analytics';
import { capabilities } from '../services/capabilities';
import { lanSettingsSchema } from '../services/handheld';
import { idSchema } from '../services/handheld-wire';
import { handheldSnapshot,limitSnapshot } from '../services/handheld-projection';
const pagination=z.object({limit:z.coerce.number().int().min(1).max(500).default(100),offset:z.coerce.number().int().min(0).max(10000000).default(0),from:z.coerce.number().int().nonnegative().optional(),to:z.coerce.number().int().nonnegative().optional(),after:z.coerce.number().int().nonnegative().optional(),search:z.string().max(300).optional(),sessionId:z.string().max(200).optional(),turnId:z.string().max(200).optional(),category:z.string().max(100).optional(),eventType:z.string().max(100).optional(),source:z.string().max(100).optional(),origin:z.string().max(30).optional(),status:z.string().max(30).optional(),project:z.string().max(300).optional(),archived:z.enum(['true','false']).optional(),sort:z.enum(['updatedAt','createdAt']).optional()});
export function envelope(data:any,requestId:string=randomUUID(),meta?:any):Envelope{return{protocolVersion:'1.0',requestId,timestamp:Date.now(),ok:true,data,meta};}
export async function buildServer(m:Monitor,port=3210){
  const app=Fastify({logger:false,bodyLimit:65536,forceCloseConnections:true});const accessKey=randomBytes(32).toString('hex');
  const connections=new Set<import('node:net').Socket>();
  app.server.on('connection',socket=>{connections.add(socket);socket.on('close',()=>connections.delete(socket));});
  app.addHook('preClose',async()=>{for(const socket of connections)socket.destroy();});
  writeFileSync(path.join(m.dataDir,'.access-key'),accessKey,{mode:0o600});
  const equal=(a:string,b:string)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
  app.addHook('onRequest',async(req,reply)=>{
    const host=req.headers.host;const hosts=[`127.0.0.1:${port}`,`localhost:${port}`];const allowedOrigin=!req.headers.origin||hosts.some(h=>req.headers.origin===`http://${h}`);
    if(!host||!hosts.includes(host)||!allowedOrigin)return reply.code(403).send({protocolVersion:'1.0',requestId:req.id,timestamp:Date.now(),ok:false,data:null,error:{code:'LOCAL_ONLY',message:'仅允许本机同源访问'}});
    reply.header('X-Content-Type-Options','nosniff').header('Referrer-Policy','no-referrer').header('Cache-Control','no-store').header('Content-Security-Policy',"default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    if(req.url.split('?')[0]==='/api/v1/bootstrap'){
      if(req.headers['x-monitor-client']!=='1')return reply.code(403).send({protocolVersion:'1.0',requestId:req.id,timestamp:Date.now(),ok:false,data:null,error:{code:'CLIENT_HEADER_REQUIRED',message:'缺少同源客户端标识'}});return;
    }
    if(req.url.startsWith('/api/')){const bearer=(req.headers.authorization||'').replace(/^Bearer /,'');if(!equal(bearer,accessKey))return reply.code(401).send({protocolVersion:'1.0',requestId:req.id,timestamp:Date.now(),ok:false,data:null,error:{code:'UNAUTHORIZED',message:'需要本地访问密钥'}});}
    if(req.url.startsWith('/ws')){const protocols=String(req.headers['sec-websocket-protocol']||'').split(',').map(s=>s.trim());if(!protocols.some(p=>equal(p,accessKey)))return reply.code(401).send({ok:false,error:{code:'UNAUTHORIZED',message:'WebSocket 需要本地密钥'}});}
  });
  app.setErrorHandler((e,req,reply)=>{
    const validation=e instanceof z.ZodError;const status=validation?400:(e as any).statusCode||500;
    reply.code(status).send({protocolVersion:'1.0',requestId:req.id,timestamp:Date.now(),ok:false,data:null,error:{code:validation?'INVALID_ARGUMENT':status===404?'NOT_FOUND':'REQUEST_FAILED',message:validation?e.issues.map(i=>i.path.join('.')+': '+i.message).join('; '):safeError(e)}});
  });
  app.setNotFoundHandler((req,reply)=>reply.code(404).send({protocolVersion:'1.0',requestId:req.id,timestamp:Date.now(),ok:false,data:null,error:{code:'NOT_FOUND',message:'接口不存在'}}));
  const get=(url:string,fn:(req:any,reply:any)=>any)=>app.get('/api/v1'+url,async(req,reply)=>envelope(redact(await fn(req,reply)),req.id));
  const q=(req:any)=>pagination.parse(req.query);
  get('/bootstrap',()=>({accessKey,protocolVersion:'1.0'})); // intentionally not redacted: this is a generated local service key, never a Codex credential
  get('/system/status',()=>m.status());get('/snapshot',()=>m.snapshot());
  get('/system/resources',req=>({current:m.system.latest,history:(m.store.db.prepare('SELECT data FROM system_metrics ORDER BY timestamp DESC LIMIT ?').all(q(req).limit) as any[]).map(r=>JSON.parse(r.data)).reverse()}));
  get('/codex/detect',()=>m.detect());get('/codex/config',()=>m.sources.config());get('/capabilities',()=>capabilities());
  get('/sessions',req=>m.store.listSessions(q(req)));
  get('/sessions/:id',async(req,reply)=>{const s=m.store.getSession(req.params.id);if(!s){reply.code(404);throw Object.assign(new Error('会话不存在'),{statusCode:404});}return s;});
  get('/events',req=>m.store.events(q(req)));
  get('/sessions/:id/events',req=>m.store.events({...q(req),sessionId:req.params.id}));
  get('/sessions/:id/turns',req=>{const query=q(req);return m.store.projections('turns',req.params.id,query.limit,query.offset);});
  get('/sessions/:id/history',req=>{const query=q(req);return m.sources.sessionHistory(req.params.id,query.limit,query.offset);});
  get('/sessions/:id/files',req=>{const query=q(req);return m.store.projections('file_changes',req.params.id,query.limit,query.offset);});
  get('/sessions/:id/diff',async req=>{const s=m.store.getSession(req.params.id);if(!s?.cwd)throw new Error('会话未提供 CWD');const f=z.object({file:z.string().max(2048).optional()}).parse(req.query);return m.git.diff(s.cwd,f.file);});
  get('/commands',req=>{const query=q(req);return m.store.projections('commands',query.sessionId,query.limit,query.offset);});
  get('/files',req=>{const query=q(req);return m.store.projections('file_changes',query.sessionId,query.limit,query.offset);});
  get('/usage/summary',req=>{const query=q(req);return usageSummary(m.store,query.from,query.to);});
  get('/processes',()=>({rows:m.system.latest.processes||[],scope:'process',sessionAssociation:'无法确认'}));
  get('/git/status',req=>{const query=z.object({cwd:z.string().max(2048).optional(),sessionId:z.string().max(200).optional()}).parse(req.query);const cwd=query.cwd||m.store.getSession(query.sessionId||'')?.cwd;if(!cwd)throw new Error('请选择提供了 CWD 的会话');return m.git.status(cwd);});
  get('/alerts',req=>{const query=q(req);return {rows:(m.store.db.prepare('SELECT * FROM alerts ORDER BY timestamp DESC LIMIT ? OFFSET ?').all(query.limit,query.offset) as any[]).map(r=>({...r,data:JSON.parse(r.data)})),total:(m.store.db.prepare('SELECT count(*) n FROM alerts').get() as any).n};});
  get('/settings',()=>m.settings.value);
  get('/handhelds',()=>m.handheld.status());
  get('/handhelds/preview',()=>limitSnapshot(handheldSnapshot(m,m.handheld.settings)));
  get('/handhelds/protocol',()=>({text:readFileSync(path.join(m.root,'HANDHELD_PROTOCOL.md'),'utf8')}));
  app.put('/api/v1/handhelds/settings',async req=>envelope(m.handheld.configure(lanSettingsSchema.parse(req.body)),req.id));
  app.post('/api/v1/handhelds/scan',async req=>envelope(m.handheld.scan(),req.id));
  app.post('/api/v1/handhelds/pair',async req=>{const v=z.object({deviceId:idSchema}).parse(req.body);return envelope(m.handheld.pair(v.deviceId),req.id);});
  app.post('/api/v1/handhelds/cancel',async req=>{const v=z.object({requestId:z.uuid()}).parse(req.body);return envelope(m.handheld.cancel(v.requestId),req.id);});
  app.post('/api/v1/handhelds/pause',async req=>{const v=z.object({deviceId:idSchema,paused:z.boolean()}).parse(req.body);return envelope(m.handheld.pause(v.deviceId,v.paused),req.id);});
  app.post('/api/v1/handhelds/unpair',async req=>{const v=z.object({deviceId:idSchema}).parse(req.body);return envelope(await m.handheld.unpair(v.deviceId),req.id);});
  app.put('/api/v1/settings',async(req)=>envelope(await m.configure(req.body),req.id));
  get('/sources',()=>({watcher:m.watcher.state,health:m.sources.health,databases:m.sources.catalog(),appServer:m.appServer.latest}));
  get('/databases',()=>m.sources.catalog());
  get('/databases/rows',req=>{const input=z.object({db:z.string().min(1).max(200),table:z.string().min(1).max(200)}).parse(req.query);const query=q(req);return m.sources.rows(input.db,input.table,Math.min(100,query.limit),query.offset,query.sessionId,query.search);});
  get('/inventory',()=>m.sources.inventory());
  get('/outputs/:id',(req,reply)=>{const id=z.string().regex(/^[a-f0-9]{64}$/).parse(req.params.id);if(!m.store.db.prepare('SELECT id FROM output_blobs WHERE id=?').get(id))throw new Error('输出不存在');return {id,text:readFileSync(path.join(m.dataDir,'outputs',id+'.txt'),'utf8')};});
  app.post('/api/v1/adapters/app-server/probe',async req=>envelope(await m.appServer.probe(m.settings.value.appServerPath,m.settings.value.codexHome),req.id));
  app.post('/api/v1/database/backup',async(req)=>{const name=`monitor-backup-${Date.now()}.sqlite`;await m.store.db.backup(path.join(m.dataDir,name));return envelope({path:path.join(m.dataDir,name)},req.id);});
  get('/export',req=>{const query=q(req);return {snapshot:m.snapshot(),events:m.store.events(query),note:'仅导出当前分页的事件，完整历史请分页拉取 events'};});
  get('/protocol',()=>JSON.parse(readFileSync(path.join(m.root,'shared','protocol.schema.json'),'utf8')));
  // One read interface for consumers that prefer a resource selector over individual routes.
  get('/query',req=>{const resource=z.enum(['snapshot','sessions','events','usage','processes','capabilities']).parse(req.query.resource);const query=q(req);return ({snapshot:()=>m.snapshot(),sessions:()=>m.store.listSessions(query),events:()=>m.store.events(query),usage:()=>usageSummary(m.store,query.from,query.to),processes:()=>m.system.latest.processes||[],capabilities:()=>capabilities()}[resource])();});
  await app.register(websocket,{preClose:function(done){for(const client of this.websocketServer.clients)client.terminate();this.websocketServer.close(()=>done());},options:{maxPayload:65536,handleProtocols:(protocols)=>protocols.has('codex-monitor')?'codex-monitor':false}});
  app.get('/ws',{websocket:true},(socket,req)=>{
    let alive=true;const send=(type:string,data:any)=>{if(socket.readyState!==1)return;if(socket.bufferedAmount>8*1024*1024){socket.close(1013,'backpressure; reconnect with cursor');return;}socket.send(JSON.stringify(envelope(data,randomUUID(),{type})));};
    const parsed=z.object({after:z.coerce.number().int().nonnegative().optional()}).safeParse(req.query);if(!parsed.success){socket.close(1008,'invalid cursor');return;}
    const after=parsed.data.after,high=m.store.highWater(),low=m.store.lowWater();
    send('hello',{sequence:high,oldestSequence:low,heartbeatMs:15000});
    if(after!==undefined){if(after>high || after<low-1 && low>0 || high-after>5000)send('resync.required',{reason:'cursor_outside_retained_window',sequence:high});else{let cursor=after;while(cursor<high){const page=m.store.events({after:cursor,limit:500}).rows.filter(e=>e.sequence!<=high);if(!page.length)break;for(const e of page)send('event',e);cursor=page.at(-1)!.sequence!;}}}
    const listener=(e:MonitorEvent)=>send('event',e);m.store.listeners.add(listener);
    socket.on('pong',()=>{alive=true;});socket.on('message',data=>{try{const msg=JSON.parse(data.toString());if(msg.type==='ping'){alive=true;send('heartbeat',{sequence:m.store.highWater()});}}catch{socket.close(1008,'invalid JSON');}});
    const heartbeat=setInterval(()=>{if(!alive){socket.terminate();return;}alive=false;socket.ping();send('heartbeat',{sequence:m.store.highWater()});},15000);
    socket.on('close',()=>{clearInterval(heartbeat);m.store.listeners.delete(listener);});
  });
  if(existsSync(path.join(m.root,'dist','index.html')))await app.register(fastifyStatic,{root:path.join(m.root,'dist'),prefix:'/'});
  return app;
}
