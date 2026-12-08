import { useEffect,useRef } from 'react';
import { Alert,Empty,Tag } from 'antd';
import * as echarts from 'echarts';
export const formatNumber=(n?:number|null)=>n===undefined||n===null?'—':new Intl.NumberFormat('en-US',{notation:Math.abs(n)>=1e6?'compact':'standard',maximumFractionDigits:1}).format(n);
export const bytes=(n?:number|null)=>n===undefined||n===null?'未提供':n>=1073741824?(n/1073741824).toFixed(1)+' GB':n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?(n/1024).toFixed(1)+' KB':n.toFixed(0)+' B';
export const time=(n:any)=>n?new Date(n).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'未提供';
export const shortTime=(n:any)=>n?new Date(n).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';
const labels:Record<string,string>={RUNNING:'执行中',WAITING:'等待输入 / 审批',COMPLETED:'已完成',FAILED:'失败',INTERRUPTED:'已中断',IDLE:'空闲',UNKNOWN:'无法确认',RECORDED:'已记录',inProgress:'执行中',completed:'已完成',failed:'失败'};
export function Status({value}:{value?:string}){return <span className={'status status-'+(value||'UNKNOWN').toLowerCase()}><i/>{labels[value||'UNKNOWN']||value||'无法确认'}</span>;}
export function Source({value}:{value?:string}){return <Tag bordered={false} className="source-tag">{value||'Unknown'}</Tag>;}
export function Json({value,maxHeight=440}:{value:any,maxHeight?:number}){return <pre className="json-view" style={{maxHeight}}>{JSON.stringify(value,null,2)}</pre>;}
export function ErrorNote({error}:{error?:string}){return error?<Alert type="error" title={error} showIcon className="error-note"/>:null;}
export function NoData({description='尚无可用记录'}:{description?:string}){return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={description}/>;}
export function Chart({option,height=260}:{option:echarts.EChartsOption,height?:number}){
  const ref=useRef<HTMLDivElement>(null);const chart=useRef<echarts.ECharts|undefined>(undefined);
  const applied=useRef('');
  useEffect(()=>{if(!ref.current)return;applied.current='';chart.current=echarts.init(ref.current,'dark',{renderer:'svg'});let frame=0;const ro=new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>chart.current?.resize());});ro.observe(ref.current);return()=>{cancelAnimationFrame(frame);ro.disconnect();chart.current?.dispose();};},[]);
  useEffect(()=>{
    // Polling returns fresh objects even when the values are unchanged. Avoid
    // reapplying those options, and keep a stable identity for unnamed series.
    const signature=JSON.stringify(option,(_,value)=>typeof value==='function'?value.toString():value);
    if(applied.current===signature)return;
    const tooltip=Array.isArray(option.tooltip)?option.tooltip:({backgroundColor:'#17222d',borderColor:'#344454',textStyle:{color:'#dbe8f2',fontSize:12},confine:true,extraCssText:'max-width:calc(100vw - 24px);box-shadow:0 6px 24px #0005;',...option.tooltip});
    const series=(Array.isArray(option.series)?option.series:option.series?[option.series]:[]).map((s,index)=>({...s,id:s.id??`monitor-${s.type}-${s.name??index}`,animation:false,animationDuration:0,animationDurationUpdate:0,stateAnimation:{duration:0}}));
    chart.current?.setOption({backgroundColor:'transparent',textStyle:{fontFamily:'Segoe UI, Microsoft YaHei, sans-serif',color:'#94a8bb'},...option,tooltip,series,animation:false,animationDuration:0,animationDurationUpdate:0,stateAnimation:{duration:0}},{notMerge:false,replaceMerge:['series']});
    applied.current=signature;
  },[option]);
  return <div ref={ref} className="monitor-chart" role="img" aria-label="统计图表" style={{height,width:'100%',minWidth:0}}/>;
}
export function Panel({title,eyebrow,extra,children,className=''}:{title:string,eyebrow?:string,extra?:React.ReactNode,children:React.ReactNode,className?:string}){return <section className={'panel '+className}><div className="panel-heading"><div>{eyebrow&&<span className="eyebrow">{eyebrow}</span>}<h3>{title}</h3></div>{extra}</div>{children}</section>;}
