import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Store } from '../database/store';
import { contained, redact, safeError } from '../core/security';
const exec=promisify(execFile);
export class GitMonitor {
  cache=new Map<string,{at:number,data:any}>();
  constructor(public store:Store){}
  async status(cwd:string) {
    const known=this.store.listSessions({limit:100000}).rows.some(s=>s.cwd&&contained(s.cwd,cwd));if(!known)throw new Error('仅允许已发现会话的项目目录');
    const cached=this.cache.get(cwd);if(cached&&Date.now()-cached.at<5000)return cached.data;
    const run=async(args:string[])=>{const r=await exec('git',['-c','core.quotepath=false','-C',cwd,...args],{windowsHide:true,timeout:8000,maxBuffer:8*1024*1024,env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0'}});return r.stdout;};
    try {
      const settled=await Promise.allSettled([run(['status','--porcelain=v1','-z']),run(['branch','--show-current']),run(['rev-parse','HEAD']),run(['log','-8','--format=%H%x09%an%x09%aI%x09%s']),run(['rev-list','--left-right','--count','HEAD...@{upstream}']),run(['diff','--no-ext-diff','--no-textconv','--numstat'])]);
      if(settled[0].status==='rejected')throw settled[0].reason;
      const get=(i:number)=>settled[i].status==='fulfilled'?(settled[i] as PromiseFulfilledResult<string>).value:'';
      const entries=get(0).split('\0').filter(Boolean),files:any[]=[];
      for(let i=0;i<entries.length;i++){const e=entries[i],index=e[0],worktree=e[1];files.push({path:e.slice(3),index,worktree,staged:index!==' '&&index!=='?',untracked:index==='?',conflict:/U/.test(index+worktree)||['AA','DD'].includes(index+worktree),...(index==='R'||index==='C'?{oldPath:entries[++i]}:{})});}
      const data=redact({available:true,cwd,scope:'project',attribution:'项目级变化，无法据此归属某个 Codex 任务',branch:get(1).trim()||'(detached HEAD)',commit:get(2).trim()||null,files,recentCommits:get(3).trim().split('\n').filter(Boolean).map(l=>{const [hash,author,date,...title]=l.split('\t');return{hash,author,date,title:title.join('\t')};}),aheadBehind:get(4).trim()||null,numstat:get(5),timestamp:Date.now()});
      this.cache.set(cwd,{at:Date.now(),data});return data;
    }catch(e){return {available:false,cwd,scope:'project',error:safeError(e)};}
  }
  async diff(cwd:string,file?:string){await this.status(cwd); if(!this.store.listSessions({limit:100000}).rows.some(s=>s.cwd&&contained(s.cwd,cwd)))throw new Error('项目不在监控范围');if(file&&(!contained(cwd,`${cwd}/${file}`,false)||file.startsWith('-')))throw new Error('文件路径越界');
    const {stdout}=await exec('git',['-c','core.quotepath=false','-C',cwd,'diff','--no-ext-diff','--no-textconv','HEAD','--',...(file?[file]:[])],{windowsHide:true,timeout:8000,maxBuffer:8*1024*1024,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}});return {diff:redact(stdout),scope:'project',attribution:'项目级 Git 差异，非当前任务的修改归属证明'};
  }
}
