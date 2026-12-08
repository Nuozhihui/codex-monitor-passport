import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync,unlinkSync } from 'node:fs';
import { Monitor } from './core/monitor';
import { buildServer } from './api/server';
import { ensureTray } from './services/tray';
const root=process.env.MONITOR_ROOT?path.resolve(process.env.MONITOR_ROOT):path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const port=Number(process.env.MONITOR_PORT||3210);if(!Number.isInteger(port)||port<1||port>65535)throw new Error('MONITOR_PORT 无效');
const dataDir=path.resolve(process.env.MONITOR_DATA_DIR||path.join(root,'data'));
const monitor=new Monitor(root,dataDir);await monitor.start();const app=await buildServer(monitor,port);
try {await app.listen({host:'127.0.0.1',port});}catch(e){await app.close();await monitor.close();throw e;}
writeFileSync(path.join(dataDir,'runtime.json'),JSON.stringify({pid:process.pid,port,startedAt:monitor.startedAt,url:`http://127.0.0.1:${port}`}));
ensureTray(root,dataDir,port);
console.log(`Codex Monitor: http://127.0.0.1:${port} · 本地只读 · Ctrl+C 停止`);
let closing=false;const close=async()=>{if(closing)return;closing=true;await app.close();await monitor.close();try{unlinkSync(path.join(dataDir,'runtime.json'));}catch{}process.exit(0);};
process.on('SIGINT',()=>void close());process.on('SIGTERM',()=>void close());
