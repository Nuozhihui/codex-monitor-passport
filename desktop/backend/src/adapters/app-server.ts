import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync,readFileSync,writeFileSync } from 'node:fs';
import path from 'node:path';
import { safeError } from '../core/security';
// This separate process only initializes and lists threads. It never creates or resumes a thread.
export class AppServerAdapter {
  latest:any={state:'unverified',note:'独立 app-server 未验证；不会假定可附加到 Desktop / VS Code 的活动连接'};
  busy=false;
  constructor(public dataDir?:string){if(dataDir)try{this.latest=JSON.parse(readFileSync(path.join(dataDir,'app-server-probe.json'),'utf8'));}catch{}}
  async probe(executable:string,home:string){
    if(this.busy)throw new Error('探测正在进行');
    if(!executable||!existsSync(executable))throw new Error('请配置 codex.exe 的完整路径');
    this.busy=true;
    try {return await new Promise<any>((resolve)=>{
      const child=spawn(executable,['app-server'],{windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,CODEX_HOME:home}});const lines=createInterface({input:child.stdout});let visible=0;let finished=false;let initialized=false;let notificationCount=0;let error='';
      const finish=(data:any)=>{if(finished)return;finished=true;clearTimeout(timer);lines.close();child.stdin.end();child.kill();this.latest={...data,at:Date.now(),liveAttach:'unverified',liveSubscription:'unsupported_in_v1',note:'独立进程仅验证 initialize 与 thread/list；列表可见不证明可订阅既有客户端的实时活动'};if(this.dataDir)writeFileSync(path.join(this.dataDir,'app-server-probe.json'),JSON.stringify(this.latest,null,2));resolve(this.latest);};
      const timer=setTimeout(()=>finish({state:'partial',initialized,visibleThreads:visible,error:error||'探测超时'}),10000);
      child.on('error',e=>finish({state:'unsupported',error:safeError(e)}));child.on('exit',code=>{if(!finished)finish({state:'partial',initialized,visibleThreads:visible,error:error||`进程退出 ${code}`});});
      child.stderr.on('data',b=>{error=safeError(b.toString()).slice(0,400);});
      const send=(o:any)=>child.stdin.write(JSON.stringify(o)+'\n');
      lines.on('line',line=>{try{const m=JSON.parse(line);if(m.method)notificationCount++;if(m.id===1){if(m.error)return finish({state:'unsupported',error:safeError(JSON.stringify(m.error))});initialized=true;send({method:'initialized',params:{}});send({id:2,method:'thread/list',params:{limit:20}});}if(m.id===2){if(m.error)return finish({state:'partial',initialized,error:safeError(JSON.stringify(m.error))});visible=m.result?.data?.length||m.result?.threads?.length||0;finish({state:'available',initialized,visibleThreads:visible,notificationCount,server:m.result?.serverInfo});}}catch{}});
      send({id:1,method:'initialize',params:{clientInfo:{name:'codex_monitor_readonly_probe',title:'Codex Monitor',version:'1.0.0'},capabilities:{experimentalApi:false}}});
    });}finally{this.busy=false;}
  }
}
