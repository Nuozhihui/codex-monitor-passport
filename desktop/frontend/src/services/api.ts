import type { Envelope } from '../../../shared/types/Event';
let accessKey='';
let bootstrapRequest:Promise<string>|undefined;
export function bootstrap():Promise<string>{
  if(bootstrapRequest)return bootstrapRequest;
  bootstrapRequest=(async()=>{const response=await fetch('/api/v1/bootstrap',{cache:'no-store',signal:AbortSignal.timeout(10000),headers:{'x-monitor-client':'1'}});const value=await response.json();if(!response.ok||!value.ok)throw new Error(value.error?.message||'本地连接失败');accessKey=value.data.accessKey;return accessKey;})().finally(()=>{bootstrapRequest=undefined;});
  return bootstrapRequest;
}
export async function api<T=any>(url:string,options?:RequestInit):Promise<T>{
  const send=()=>fetch('/api/v1'+url,{...options,cache:'no-store',signal:options?.signal??AbortSignal.timeout(15000),headers:{'Content-Type':'application/json',...options?.headers,Authorization:'Bearer '+accessKey}});
  let response=await send();if(response.status===401){await bootstrap();response=await send();}
  const value:Envelope<T>=await response.json();if(!response.ok||!value.ok)throw new Error(value.error?.message||`请求失败 ${response.status}`);return value.data;
}
export function query(params:Record<string,any>){const p=new URLSearchParams();for(const[k,v]of Object.entries(params))if(v!==''&&v!==undefined&&v!==null)p.set(k,String(v));return p.toString();}
export async function downloadJson(name:string,value:any){const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
