import { create } from 'zustand';
import { api,bootstrap } from '../services/api';
import type { MonitorEvent,Session } from '../../../shared/types/Event';
export const AUTO_REFRESH_MS=2000;
interface State { connected:boolean;ready:boolean;error:string;revision:number;snapshot:any;sessions:Session[];events:MonitorEvent[];selectedSession:string;lastSequence:number;lastUpdatedAt:number;setSelected:(s:string)=>void }
export const useMonitor=create<State>(set=>({connected:false,ready:false,error:'',revision:0,snapshot:null,sessions:[],events:[],selectedSession:'',lastSequence:0,lastUpdatedAt:0,setSelected:s=>set({selectedSession:s})}));

// All callbacks belong to one lifecycle; obsolete sockets cannot restart themselves.
interface Connection { sync:()=>Promise<void>; close:()=>void }
let connection:Connection|undefined;
export async function connectMonitor(){
  disconnectMonitor();
  let stopped=false,socket:WebSocket|undefined,retry:ReturnType<typeof setTimeout>|undefined,update:ReturnType<typeof setTimeout>|undefined;
  let inFlight:Promise<void>|undefined,sequence=0,reconnects=0,lastMessageAt=Date.now();
  const seen=new Set<string>();
  const sync=():Promise<void>=>{
    if(stopped)return Promise.resolve();
    if(inFlight)return inFlight;
    inFlight=(async()=>{
      try{
        const [snapshot,sessions]=await Promise.all([api('/snapshot'),api('/sessions?limit=500')]);
        if(stopped)return;
        useMonitor.setState(s=>({snapshot,sessions:sessions.rows,ready:true,error:'',lastUpdatedAt:Date.now(),revision:s.revision+1}));
      }catch(e){if(!stopped)useMonitor.setState({error:String(e)});}
      finally{inFlight=undefined;}
    })();return inFlight;
  };
  const scheduleSync=()=>{if(!stopped&&!update)update=setTimeout(()=>{update=undefined;void sync();},150);};
  const scheduleReconnect=()=>{if(stopped||retry)return;retry=setTimeout(()=>{retry=undefined;void openSocket();},Math.min(1000*2**reconnects++,15000));};
  const openSocket=async()=>{
    if(stopped)return;
    try{
      const key=await bootstrap();if(stopped)return;
      const ws=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/ws${sequence?'?after='+sequence:''}`,['codex-monitor',key]);socket=ws;lastMessageAt=Date.now();
      ws.onopen=()=>{if(stopped||socket!==ws)return;reconnects=0;lastMessageAt=Date.now();useMonitor.setState({connected:true,error:''});void sync();};
      ws.onmessage=message=>{
        if(stopped||socket!==ws)return;lastMessageAt=Date.now();
        try{
          const e=JSON.parse(message.data),type=e.meta?.type;
          if(type==='hello'){if(!sequence)sequence=e.data.sequence;useMonitor.setState({lastSequence:sequence});return;}
          if(type==='resync.required'){sequence=e.data.sequence;useMonitor.setState({lastSequence:sequence});scheduleSync();return;}
          if(type!=='event')return;
          const event=e.data as MonitorEvent;if(seen.has(event.id))return;seen.add(event.id);if(seen.size>5000)seen.delete(seen.values().next().value!);
          sequence=Math.max(sequence,event.sequence||0);
          useMonitor.setState(s=>({events:[event,...s.events].slice(0,300),lastSequence:sequence,snapshot:event.category==='system'&&s.snapshot?{...s.snapshot,resources:{...s.snapshot.resources,...event.payload}}:s.snapshot}));
          scheduleSync();
        }catch{useMonitor.setState({error:'收到无法解析的实时消息'});scheduleSync();}
      };
      ws.onclose=()=>{if(stopped||socket!==ws)return;socket=undefined;useMonitor.setState({connected:false});scheduleReconnect();};
      ws.onerror=()=>ws.close();
    }catch(e){if(!stopped){useMonitor.setState({connected:false,error:String(e)});scheduleReconnect();}}
  };
  const resume=()=>{if(stopped||document.visibilityState==='hidden')return;void sync();if(!socket&&!retry)void openSocket();};
  window.addEventListener('focus',resume);document.addEventListener('visibilitychange',resume);
  const periodic=setInterval(()=>{
    // Also capture database-only changes when no WS event is delivered.
    void sync();
    if(socket&&Date.now()-lastMessageAt>35000)socket.close();
  },AUTO_REFRESH_MS);
  connection={sync,close:()=>{stopped=true;clearInterval(periodic);if(retry)clearTimeout(retry);if(update)clearTimeout(update);window.removeEventListener('focus',resume);document.removeEventListener('visibilitychange',resume);socket?.close();useMonitor.setState({connected:false});}};
  await bootstrap().then(()=>sync()).catch(e=>{if(!stopped)useMonitor.setState({error:String(e)});});
  if(!stopped)void openSocket();
}
export function disconnectMonitor(){connection?.close();connection=undefined;}
export async function refreshMonitor(){await connection?.sync();}
