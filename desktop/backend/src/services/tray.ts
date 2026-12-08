import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

/** Windows owns the tray UI in a detached STA process; its mutex prevents duplicates. */
export function ensureTray(root:string,dataDir:string,port:number){
  if(process.platform!=='win32'||process.env.MONITOR_NO_TRAY==='1')return;
  const script=path.join(root,'scripts','tray.ps1');if(!existsSync(script))return;
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-STA','-File',script,'-Attach','-Port',String(port),'-DataDir',dataDir],{windowsHide:true,detached:true,stdio:'ignore'});
  child.on('error',()=>console.error('Windows tray could not start; use scripts/tray.ps1 to inspect.'));
  child.unref();
}
