import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { Store } from '../database/store';
import { safeError } from '../core/security';
const exec=promisify(execFile);
const cpuTimes=()=>os.cpus().reduce((a,c)=>({idle:a.idle+c.times.idle,total:a.total+Object.values(c.times).reduce((x,y)=>x+y,0)}),{idle:0,total:0});
export class SystemMonitor {
  latest:any={available:false,processes:[],note:'等待首次 Windows 采样'};timer?:NodeJS.Timeout;busy=false;prevCpu=cpuTimes();prevAt=Date.now();prevProcesses=new Map<number,number>();prevNet?:{rx:number,tx:number};
  constructor(public store:Store,public root:string,public interval:number){}
  async sample(){
    if(this.busy)return;this.busy=true;
    try{
      const now=Date.now(),cpu=cpuTimes(),elapsed=now-this.prevAt,delta=cpu.total-this.prevCpu.total;
      const base:any={available:true,timestamp:now,scope:'system',cpuPercent:delta>0?100*(1-(cpu.idle-this.prevCpu.idle)/delta):null,memoryUsed:os.totalmem()-os.freemem(),memoryTotal:os.totalmem(),cores:os.cpus().length,uptimeSeconds:os.uptime(),platform:os.platform(),processes:[],gpu:null,gpuNote:'未提供',network:null,disk:null};
      if(process.platform==='win32') {
        try {
          const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(this.root,'scripts','resources.ps1')],{windowsHide:true,timeout:15000,maxBuffer:4*1024*1024});const data=JSON.parse(stdout.replace(/^\uFEFF/,''));
          const candidates=asArray(data.processes),allowed=new Set<number>();
          for(const p of candidates)if(/codex|^Code\.exe$/i.test(p.Name))allowed.add(p.ProcessId);
          for(let i=0;i<candidates.length;i++){let changed=false;for(const p of candidates)if(allowed.has(p.ParentProcessId)&&!allowed.has(p.ProcessId)){allowed.add(p.ProcessId);changed=true;}if(!changed)break;}
          const next=new Map<number,number>();
          base.processes=candidates.filter(p=>allowed.has(p.ProcessId)&&p.ProcessId!==process.pid).map(p=>{
            const ticks=(Number(p.KernelModeTime)+Number(p.UserModeTime))/10000;next.set(p.ProcessId,ticks);const previous=this.prevProcesses.get(p.ProcessId);
            return {pid:p.ProcessId,parentPid:p.ParentProcessId,name:p.Name,memoryBytes:Number(p.WorkingSetSize),privateBytes:Number(p.PrivatePageCount),cpuPercent:previous!==undefined&&elapsed>0?Math.max(0,Math.min(100,(ticks-previous)/elapsed/os.cpus().length*100)):null,readBytes:Number(p.ReadTransferCount),writeBytes:Number(p.WriteTransferCount),startedAt:p.startedAt,uptimeSeconds:p.startedAt?Math.max(0,(now-Date.parse(p.startedAt))/1000):null,path:p.ExecutablePath,scope:'process',sessionId:null,association:/^Code\.exe$/i.test(p.Name)?'VS Code application':/codex/i.test(p.Name)?'Codex executable':'descendant of Codex / VS Code'};
          });this.prevProcesses=next;
          const net=asArray(data.network).reduce((a,p)=>({rx:a.rx+Number(p.ReceivedBytes||0),tx:a.tx+Number(p.SentBytes||0)}),{rx:0,tx:0});
          if(asArray(data.network).length){base.network={receivedBytes:net.rx,sentBytes:net.tx,downloadBytesPerSec:this.prevNet?Math.max(0,(net.rx-this.prevNet.rx)*1000/elapsed):null,uploadBytesPerSec:this.prevNet?Math.max(0,(net.tx-this.prevNet.tx)*1000/elapsed):null,scope:'system'};this.prevNet=net;}
          base.disk=data.disk?{readBytesPerSec:Number(data.disk.DiskReadBytesPersec),writeBytesPerSec:Number(data.disk.DiskWriteBytesPersec),scope:'system'}:null;
          if(data.gpuState==='available'){const engines=asArray(data.gpu);base.gpu={busiestEnginePercent:engines.length?Math.max(...engines.map(e=>Number(e.UtilizationPercentage))):0,engines:engines.slice(0,40),scope:'system',vramBytes:null};base.gpuNote='Windows GPU 最忙引擎利用率；显存未提供';}
          base.processDetection={desktop:base.processes.some((p:any)=>/codex/i.test(p.name)),vscode:base.processes.some((p:any)=>/^Code\.exe$/i.test(p.name)),note:'VS Code 运行不等于 Codex 插件正在运行；会话来源由记录证据判断'};
        }catch(e){base.collectionError=safeError(e);}
      } else base.note='非 Windows 平台，仅提供系统指标';
      this.latest=base;this.prevCpu=cpu;this.prevAt=now;
      this.store.db.prepare('INSERT OR REPLACE INTO system_metrics VALUES(?,?)').run(now,JSON.stringify(base));
      this.store.batch([{id:randomUUID(),source:'windows',timestamp:now,category:'system',eventType:'system.updated',parserVersion:1,payload:{...base,processes:undefined},confidence:1}]);
    }finally{this.busy=false;}
  }
  start(){void this.sample();this.timer=setInterval(()=>void this.sample(),this.interval);}
  async close(){if(this.timer)clearInterval(this.timer);while(this.busy)await new Promise(r=>setTimeout(r,30));}
}
function asArray(v:any):any[]{return !v?[]:Array.isArray(v)?v:[v];}
