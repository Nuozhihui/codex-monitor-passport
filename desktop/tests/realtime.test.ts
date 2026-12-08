import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectMonitor,disconnectMonitor,useMonitor,AUTO_REFRESH_MS } from '../frontend/src/stores/monitor';

test('frontend synchronizes database-only changes without any WebSocket messages and stops on disconnect',async(t)=>{
  t.mock.timers.enable({apis:['setInterval','setTimeout','Date']});
  const windowTarget=new EventTarget(),documentTarget=Object.assign(new EventTarget(),{visibilityState:'visible'});
  const saved=new Map<string,PropertyDescriptor|undefined>();
  const replace=(key:string,value:any)=>{saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});};
  t.after(()=>{for(const [key,descriptor] of saved){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);}});
  replace('window',windowTarget);
  replace('document',documentTarget);
  replace('location',{protocol:'http:',host:'127.0.0.1:3210'});
  class SilentSocket {
    onopen:any;onclose:any;onmessage:any;onerror:any;
    constructor(public url:string,public protocols:string[]){}
    close(){this.onclose?.();}
  }
  replace('WebSocket',SilentSocket);
  let version=1,requests=0,reauth=false,credentials=0;
  replace('fetch',async(url:any,options:any)=>{
    if(String(url).endsWith('/bootstrap')){credentials++;return {ok:true,status:200,json:async()=>({ok:true,data:{accessKey:'local-key'}})};}
    if(reauth){reauth=false;return {ok:false,status:401,json:async()=>({ok:false})};}
    requests++;
    return {ok:true,status:200,json:async()=>({ok:true,data:String(url).endsWith('/snapshot')?{version,counts:{total:version}}:{rows:[{id:'session',title:'title-'+version}]}})};
  });
  const settle=async()=>{for(let i=0;i<40;i++)await Promise.resolve();};
  try{
    await connectMonitor();assert.equal(useMonitor.getState().snapshot.version,1);
    version=2;t.mock.timers.tick(AUTO_REFRESH_MS);await settle();
    assert.equal(useMonitor.getState().snapshot.version,2);
    assert.equal(useMonitor.getState().sessions[0].title,'title-2');
    const updated=useMonitor.getState().lastUpdatedAt;assert.ok(updated>0);
    version=3;reauth=true;const before=credentials;t.mock.timers.tick(AUTO_REFRESH_MS);await settle();
    assert.equal(useMonitor.getState().snapshot.version,3);assert.ok(credentials>before,'HTTP 401 reacquires local credentials without waiting for WS');
    version=4;windowTarget.dispatchEvent(new Event('focus'));await settle();assert.equal(useMonitor.getState().snapshot.version,4);
    disconnectMonitor();const count=requests;t.mock.timers.tick(AUTO_REFRESH_MS*4);await settle();assert.equal(requests,count);
  }finally{disconnectMonitor();t.mock.timers.reset();}
});
