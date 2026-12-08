import { randomUUID } from 'node:crypto';
import { Store } from '../database/store';
import { SettingsStore } from './settings';
import { RolloutWatcher } from '../adapters/rollout-watcher';
import { LocalSources } from '../adapters/local-sources';
import { SystemMonitor } from '../adapters/system';
import { GitMonitor } from '../adapters/git';
import { AppServerAdapter } from '../adapters/app-server';
import { usageSummary } from '../services/analytics';
import { capabilities } from '../services/capabilities';
import { HandheldService } from '../services/handheld';
import { handheldSnapshot,limitSnapshot } from '../services/handheld-projection';
export class Monitor {
  store:Store;settings:SettingsStore;watcher!:RolloutWatcher;sources!:LocalSources;system!:SystemMonitor;git:GitMonitor;appServer:AppServerAdapter;timer?:NodeJS.Timeout;startedAt=Date.now();closed=false;
  handheld:HandheldService;
  constructor(public root:string,public dataDir:string){this.settings=new SettingsStore(dataDir);this.store=new Store(dataDir);this.git=new GitMonitor(this.store);this.appServer=new AppServerAdapter(dataDir);this.handheld=new HandheldService(dataDir,()=>limitSnapshot(handheldSnapshot(this,this.handheld.settings)));}
  async start(){await this.startAdapters();this.timer=setInterval(()=>this.maintenance(),15000);this.maintenance();this.handheld.start();}
  async startAdapters(){const s=this.settings.value;this.sources=new LocalSources(s.codexHome,this.store);this.sources.start();this.watcher=new RolloutWatcher(this.store,s);await this.watcher.start();this.system=new SystemMonitor(this.store,this.root,s.resourceMs);this.system.start();}
  async configure(input:unknown){const value=this.settings.save(input);await this.watcher.close();await this.sources.close();await this.system.close();await this.startAdapters();return value;}
  maintenance(){
    const cutoff=Date.now()-this.settings.value.staleSeconds*1000;
    for(const s of this.store.listSessions({limit:100000}).rows)if(s.status==='RUNNING'&&s.updatedAt<cutoff)this.store.batch([{id:randomUUID(),source:'local_db',sessionId:s.id,timestamp:Date.now(),category:'session',eventType:'session.updated',parserVersion:1,confidence:0.5,payload:{session:{status:'UNKNOWN',statusBasis:'stale_activity',updatedAt:s.updatedAt},note:'近期无落盘活动，不能判断完成、卡住或仍在执行'}}]);
    this.store.cleanup(this.settings.value.retentionDays);
  }
  status(){return {name:'Codex Monitor',version:'1.0.0',startedAt:this.startedAt,uptimeSeconds:Math.floor((Date.now()-this.startedAt)/1000),readOnly:true,localOnly:true,cloudUpload:false,lanSync:{enabled:this.handheld.settings.enabled,paired:this.handheld.peers.size},watcher:this.watcher?.state,sources:this.sources?.health,sequence:this.store.highWater(),dataDir:this.dataDir,appServer:this.appServer.latest};}
  detect(){const sessions=this.store.listSessions({limit:100000}).rows;return {codexHome:this.settings.value.codexHome,processDetection:this.system.latest.processDetection||{desktop:null,vscode:null},sessionEvidence:{desktop:sessions.filter(s=>s.origin==='Desktop').length,vscode:sessions.filter(s=>s.origin==='VS Code').length,cli:sessions.filter(s=>s.origin==='CLI').length,unknown:sessions.filter(s=>s.origin==='Unknown').length},note:'Desktop originator 优先于底层 source；历史 VS Code 会话不证明插件此刻运行'};}
  snapshot(){
    const all=this.store.listSessions({limit:100000}).rows;
    const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(Date.now());const midnight=Date.parse(date+'T00:00:00+08:00');
    const completed=(this.store.db.prepare("SELECT count(*) n FROM turns WHERE status='COMPLETED' AND completed_at>=?").get(midnight) as any).n;
    return {status:this.status(),counts:{total:all.length,running:all.filter(s=>s.status==='RUNNING').length,waiting:all.filter(s=>s.status==='WAITING').length,completedToday:completed,failed:all.filter(s=>s.status==='FAILED').length,archived:all.filter(s=>s.archived).length},sessions:all.slice(0,12),events:this.store.events({limit:15}).rows,usage:usageSummary(this.store),resources:this.system.latest,capabilities:capabilities(),detection:this.detect()};
  }
  async close(){if(this.closed)return;this.closed=true;if(this.timer)clearInterval(this.timer);await this.handheld.close();await this.sources.close();await this.watcher.close();await this.system.close();this.store.close();}
}
