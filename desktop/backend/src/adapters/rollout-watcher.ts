import chokidar from 'chokidar';
import { open, stat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { Store } from '../database/store';
import { parseRecord, type ParseContext } from '../parsers/rollout';
import { contained, safeError } from '../core/security';
import type { Settings } from '../core/settings';
import type { MonitorEvent } from '../../../shared/types/Event';
export class RolloutWatcher {
  watcher?: ReturnType<typeof chokidar.watch>; timer?: NodeJS.Timeout; stopped=false; queue=new Set<string>(); working=false;
  state={files:0,imported:0,errors:0,backlog:0,lastScan:0,ready:false};
  constructor(public store: Store, public settings: Settings) {}
  roots() { return [path.join(this.settings.codexHome,'sessions'),path.join(this.settings.codexHome,'archived_sessions'),...this.settings.watchDirectories].map(p=>path.resolve(p)); }
  allowed(file:string) { return file.endsWith('.jsonl') && this.roots().some(r=>contained(r,file)); }
  async start() {
    const roots=this.roots();
    this.watcher=chokidar.watch(roots,{ignoreInitial:false,followSymlinks:false,awaitWriteFinish:{stabilityThreshold:150,pollInterval:100}});
    this.watcher.on('add',p=>this.enqueue(p)).on('change',p=>this.enqueue(p)).on('error',e=>this.store.alert('watcher','watcher',{message:safeError(e)}));
    this.timer=setInterval(()=>void this.scan(),this.settings.pollMs); await this.scan();
  }
  async scan() {
    const files: {file:string,mtime:number}[]=[];
    const walk=async(dir:string)=>{ try { for (const e of await readdir(dir,{withFileTypes:true})) { const f=path.join(dir,e.name); if (e.isDirectory()&&!e.isSymbolicLink()) await walk(f); else if(e.isFile()&&e.name.endsWith('.jsonl')) { const s=await stat(f);files.push({file:f,mtime:s.mtimeMs}); } } } catch {} };
    for(const root of this.roots()) await walk(root);
    files.sort((a,b)=>b.mtime-a.mtime); this.state.files=files.length;
    for(const {file} of files) this.queue.add(file);
    this.state.lastScan=Date.now(); this.state.ready=true; void this.drain();
  }
  enqueue(file:string) { if (this.stopped || !file.endsWith('.jsonl')) return; this.queue.add(path.resolve(file)); void this.drain(); }
  async drain() {
    if(this.working || this.stopped) return;this.working=true;
    try { while(this.queue.size && !this.stopped) { const file=this.queue.values().next().value!;this.queue.delete(file);this.state.backlog=this.queue.size;try { await this.read(file); } catch(e) {this.state.errors++;this.store.alert('file:'+createHash('sha256').update(file).digest('hex'),'read_error',{file,message:safeError(e)});} await yieldTurn(); } } finally {this.working=false;}
  }
  async read(file:string) {
    if(!this.allowed(file)) return;
    const handle=await open(file,'r');
    try {
      const s=await handle.stat(); const identity=`${s.dev}:${s.ino}:${Math.floor(s.birthtimeMs)}`;
      let cursor=this.store.db.prepare('SELECT * FROM file_cursors WHERE path=?').get(file) as any;
      const header=Buffer.alloc(Math.min(256,s.size));await handle.read(header,0,header.length,0);
      const head=createHash('sha256').update(header).digest('hex');
      let offset=cursor?.offset || 0;
      if(!cursor || cursor.identity!==identity || s.size<offset || cursor.head!==head) {offset=0;cursor=null;}
      if(offset>=s.size) return;
      const context:ParseContext=cursor?.context?JSON.parse(cursor.context):{};
      const buffer=Buffer.alloc(Math.min(16*1024*1024,s.size-offset));const {bytesRead}=await handle.read(buffer,0,buffer.length,offset);const b=buffer.subarray(0,bytesRead);
      let end=b.lastIndexOf(10);
      if(end<0) { if(b.length>=16*1024*1024) { // skip a giant record only after its newline is found, retaining a bounded read buffer
          let pos=offset+b.length;let found=-1;
          while(pos<s.size&&found<0) { const chunk=Buffer.alloc(Math.min(256*1024,s.size-pos));const r=await handle.read(chunk,0,chunk.length,pos);const n=chunk.subarray(0,r.bytesRead).indexOf(10);if(n>=0)found=pos+n+1;pos+=r.bytesRead;if(!r.bytesRead)break;await yieldTurn(); }
          if(found>=0) { this.store.alert('oversize:'+file+':'+offset,'parse_error',{file,byteOffset:offset,message:'记录超过 16 MiB，已跳过，不缓存其正文'});this.state.errors++;this.store.batch([],{path:file,offset:found,identity,size:s.size,head,context:JSON.stringify(context),updated_at:Date.now()});this.queue.add(file); }
        } return; }
      const events:MonitorEvent[]=[];let pos=0;
      while(pos<=end) {
        const newline=b.indexOf(10,pos);if(newline<0||newline>end)break;const line=b.subarray(pos,newline);const at=offset+pos;pos=newline+1;if(!line.length)continue;
        try { const r=JSON.parse(line.toString('utf8')); const hash=createHash('sha256').update(line).digest('hex'); const parsed=parseRecord(r,context,hash,at);events.push(...parsed); }
        catch(e) {this.state.errors++;this.store.alert(`parse:${file}:${at}`,'parse_error',{file,byteOffset:at,message:safeError(e)});}
      }
      this.state.imported+=this.store.batch(events,{path:file,offset:offset+end+1,identity,size:s.size,head,context:JSON.stringify(context),updated_at:Date.now()});
      if(offset+end+1<s.size && b.length===16*1024*1024) this.queue.add(file);
    } finally {await handle.close();}
  }
  async close() { this.stopped=true;if(this.timer)clearInterval(this.timer);await this.watcher?.close();while(this.working) await new Promise(r=>setTimeout(r,20)); }
}
