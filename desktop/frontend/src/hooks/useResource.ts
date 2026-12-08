import { useEffect,useState } from 'react';
import { api } from '../services/api';
import { useMonitor } from '../stores/monitor';
export function useResource<T=any>(url:string|null,live=true){
  const [data,setData]=useState<T>();const [error,setError]=useState('');const [loading,setLoading]=useState(false);const ready=useMonitor(s=>s.ready);
  useEffect(()=>{
    if(!url||!ready)return;let active=true,running=false,pending=false,initialized=false;
    const load=async()=>{
      if(!active)return;if(running){pending=true;return;}running=true;if(!initialized)setLoading(true);
      try{const value=await api<T>(url);if(active){initialized=true;setData(value);setError('');}}
      catch(e){if(active)setError(String(e));}
      finally{running=false;if(active){setLoading(false);if(pending){pending=false;void load();}}}
    };
    // Queue one follow-up instead of cancelling slow queries on every update.
    const unsubscribe=live?useMonitor.subscribe((state,previous)=>{if(state.revision!==previous.revision)void load();}):()=>{};
    void load();return()=>{active=false;unsubscribe();};
  },[url,live,ready]);return{data,error,loading};
}
