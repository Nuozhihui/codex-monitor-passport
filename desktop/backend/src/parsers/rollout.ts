import { createHash } from 'node:crypto';
import path from 'node:path';
import type { MonitorEvent, Usage } from '../../../shared/types/Event';
import { redact } from '../core/security';
export interface ParseContext { sessionId?: string; turnId?: string; origin?: string; canonicalUsage?: boolean }
export function origin(source: unknown, originator: unknown): 'Desktop'|'VS Code'|'CLI'|'Unknown' {
  const by = String(originator || '').toLowerCase(), s = String(source || '').toLowerCase();
  if (by.includes('desktop')) return 'Desktop'; if (/vscode|vs code/.test(by)) return 'VS Code';
  if (/cli|exec|terminal/.test(by) || /cli|exec/.test(s)) return 'CLI'; if (/vscode/.test(s)) return 'VS Code'; return 'Unknown';
}
export function usage(v: any): Usage { return { input:Number(v?.input_tokens)||0,cached:Number(v?.cached_input_tokens)||0,cacheWrite:Number(v?.cache_write_input_tokens)||0,output:Number(v?.output_tokens)||0,reasoning:Number(v?.reasoning_output_tokens)||0,total:Number(v?.total_tokens)||0 }; }
function text(v: any): string { if (typeof v === 'string') return v; if (Array.isArray(v)) return v.filter(x => ['input_text','output_text','text'].includes(String(x.type).toLowerCase())).map(x => x.text || '').join('\n'); return ''; }
function decode(v: any) { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return { raw: v }; } }
export function parseRecord(record: any, ctx: ParseContext, rawHash: string, byteOffset = 0): MonitorEvent[] {
  const p = record.payload || {}, t = p.type || record.type;
  const timestamp = typeof record.timestamp === 'number' ? record.timestamp : Date.parse(record.timestamp || '') || 0;
  if (record.type === 'session_meta') ctx.sessionId = p.id || p.thread_id || p.session_id;
  if (record.type === 'turn_context' || t === 'task_started' || t === 'turn_started') ctx.turnId = p.turn_id || ctx.turnId;
  if (!ctx.sessionId) return [];
  const base = { source:'rollout' as const,sessionId:ctx.sessionId,turnId:p.turn_id || ctx.turnId,timestamp,parserVersion:1,confidence:1 };
  const make = (category: string, eventType: string, payload: any, status?: string, itemId?: string): MonitorEvent => ({ ...base,id:createHash('sha256').update(`${ctx.sessionId}:${rawHash}:${category}:${eventType}:${itemId || ''}`).digest('hex'),category,eventType,payload:redact({...payload,provenance:{rawType:record.type,recordHash:rawHash,byteOffset}}),status,itemId });
  if (record.type === 'session_meta') return [make('session','session.discovered',{session:{origin:origin(p.source,p.originator),rawSource:typeof p.source==='string'?p.source:JSON.stringify(p.source),originator:p.originator,cwd:p.cwd,project:path.basename(p.cwd || ''),createdAt:Date.parse(p.timestamp)||timestamp,provider:p.model_provider,cliVersion:p.cli_version,git:p.git}})];
  if (record.type === 'turn_context') return [make('context','session.updated',{session:{cwd:p.cwd,model:p.model,provider:p.model_provider,approvalPolicy:p.approval_policy,sandbox:p.sandbox_policy,reasoningEffort:p.effort,contextWindow:p.model_context_window}})];
  if (['task_started','turn_started'].includes(t)) return [make('turn','turn.started',{...pick(p,['started_at','model_context_window','root_turn_id'])},'RUNNING')];
  if (['task_complete','task_completed','turn_completed'].includes(t)) return [make('turn','turn.completed',pick(p,['started_at','completed_at','duration_ms','time_to_first_token_ms']),'COMPLETED')];
  if (['turn_aborted','task_interrupted'].includes(t)) return [make('turn','turn.interrupted',pick(p,['reason','duration_ms']),'INTERRUPTED')];
  if (['task_failed','turn_failed','error'].includes(t)) return [make('turn','turn.failed',{message:p.message || p.error || '源记录报告错误'},'FAILED')];
  if (/approval.*request|request.*approval/.test(t)) return [make('approval','approval.requested',pick(p,['reason','command','cwd','request_id','permissions','tool']),'WAITING')];
  if (/approval.*resolv|approval.*complet/.test(t)) return [make('approval','approval.resolved',pick(p,['request_id','decision']),'RUNNING')];
  if (/request_user_input/.test(t)) return [make('approval','input.requested',pick(p,['questions','request_id']),'WAITING')];
  if (record.type === 'event_msg' && /^exec_command_(begin|end|output_delta)$/.test(t)) {
    const phase=t.slice('exec_command_'.length);const command=Array.isArray(p.command)?p.command.join(' '):p.command;
    return [make('command',phase==='begin'?'command.started':phase==='end'?'command.completed':'command.output',{command,cwd:p.cwd,output:p.aggregated_output??p.chunk??p.output,stdout:p.stdout,stderr:p.stderr,exitCode:p.exit_code,durationMs:p.duration_ms,stream:p.stream},phase==='begin'?'RUNNING':phase==='end'?(p.exit_code===0?'COMPLETED':p.exit_code==null?'UNKNOWN':'FAILED'):'RUNNING',p.call_id)];
  }
  if (record.type === 'event_msg' && /^mcp_tool_call_(begin|end)$/.test(t)) return [make('tool',t.endsWith('begin')?'tool.called':'tool.completed',{name:p.invocation?.tool,server:p.invocation?.server,arguments:p.invocation?.arguments,result:p.result,error:p.error,durationMs:p.duration_ms},t.endsWith('begin')?'RUNNING':p.error?'FAILED':'COMPLETED',p.call_id)];
  if (record.type === 'token_usage_record') { ctx.canonicalUsage = true; return [make('usage','usage.updated',{total:usage(p.thread_token_usage),turnTotal:usage(p.turn_token_usage),response:usage(p.usage),basis:'thread_token_usage',model:p.model},undefined,p.response_id)]; }
  if (t === 'token_count') { if (ctx.canonicalUsage || !p.info?.total_token_usage) return p.rate_limits ? [make('context','rate_limits.updated',{rateLimits:p.rate_limits})] : []; return [make('usage','usage.updated',{total:usage(p.info.total_token_usage),last:usage(p.info.last_token_usage),contextWindow:p.info.model_context_window,rateLimits:p.rate_limits,basis:'total_token_usage'})]; }
  if (record.type === 'response_item') {
    if (t === 'reasoning' || t === 'additional_tools') return [];
    if (t === 'message') {
      if (!['user','assistant'].includes(p.role)) return [];
      const content=text(p.content); if (!content) return [];
      return [make('message',p.role==='user'?'message.user':p.phase==='final_answer'?'message.final':'message.delta',{role:p.role,text:content,phase:p.phase,delivery:'recorded_snapshot'},p.status,p.id)];
    }
    if (['function_call','custom_tool_call'].includes(t)) {
      const args=decode(p.arguments ?? p.input); const name=p.name || 'unknown'; const command=args?.cmd || args?.command;
      if (/request_user_input/.test(name)) return [make('approval','input.requested',{name,questions:args?.questions,callId:p.call_id},'WAITING',p.call_id||p.id)];
      const cat = /exec_command|shell_command|shell|terminal/.test(name) && typeof command === 'string' ? 'command' : 'tool';
      const event=make(cat,cat==='command'?'command.started':'tool.called',{name,arguments:args,...(cat==='command'?{command,cwd:args?.workdir || args?.cwd}:{}),callId:p.call_id},'RUNNING',p.call_id || p.id);
      const patch = typeof p.input === 'string' && /apply_patch/.test(name) ? patchFiles(p.input).map((f,i)=>make('file','file.changed',{...f,attribution:'recorded_patch_intent',applied:false},'UNKNOWN',`${p.call_id}:${i}`)) : [];
      return [event,...patch];
    }
    if (['function_call_output','custom_tool_call_output'].includes(t)) return [make('tool','tool.output',{output:typeof p.output==='string'?p.output:JSON.stringify(p.output),callId:p.call_id},'RECORDED',p.call_id)];
  }
  if (record.type === 'event_msg' && t === 'item_completed') {
    const raw=p.item || {}, i={...raw,type:String(raw.type||'').replace(/^./,(c:string)=>c.toLowerCase())}, id=i.id;
    if (['reasoning','agentMessage','userMessage'].includes(i.type)) return [];
    const times={startedAt:p.started_at_ms,completedAt:p.completed_at_ms};
    const itemStatus=String(i.status||'').toLowerCase();const duration=i.durationMs??(i.duration?Number(i.duration.secs||0)*1000+Number(i.duration.nanos||0)/1e6:undefined);
    if (i.type === 'commandExecution') return [make('command','command.completed',{command:Array.isArray(i.command)?i.command.join(' '):i.command,cwd:i.cwd,output:i.aggregatedOutput??i.aggregated_output,exitCode:i.exitCode??i.exit_code,durationMs:duration,processId:i.processId??i.process_id,...times},itemStatus==='failed'?'FAILED':itemStatus==='inprogress'?'RUNNING':itemStatus==='completed'?'COMPLETED':'UNKNOWN',id)];
    if (i.type === 'fileChange') { const changes=Array.isArray(i.changes)?i.changes:Object.entries(i.changes||{}).map(([file,v])=>({path:file,...normalizeChange(v)}));return changes.map((f:any,n:number)=>make('file','file.changed',{path:f.path,kind:typeof f.kind==='object'?f.kind.type:f.kind,diff:f.diff || '',attribution:'recorded_tool_item',applied:itemStatus==='completed',...diffStats(f.diff || ''),...times},i.status,`${id}:${n}`)); }
    if (i.type === 'mcpToolCall') return [make('tool','tool.completed',{name:i.tool,server:i.server,arguments:i.arguments,result:i.result,error:i.error,durationMs:duration,...times},i.status,id)];
    return [make('tool','tool.completed',{name:i.type,status:i.status,...pick(i,['query','url','path','result','durationMs']),...times},i.status,id)];
  }
  if (t === 'user_message' || t === 'agent_message') return []; // response_item is the canonical visible message; avoid duplicates
  if (record.type === 'compacted' || /compaction/.test(t)) return [make('context','context.compacted',{available:true})];
  if (record.type === 'world_state' || record.type === 'event_msg' && t === 'thread_settings_applied') return [];
  return [make('unknown','record.unmapped',{type:record.type,subtype:t,keys:Object.keys(p),note:'保留结构元信息，未将未知载荷当作已支持字段'})];
}
function pick(o:any, keys:string[]) { return Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k,o[k]])); }
function normalizeChange(v:any){const kind=String(v?.type||v?.kind||'unknown').toLowerCase();const content=v?.content||v?.add?.content;const diff=v?.unified_diff||v?.diff||v?.update?.unified_diff||(typeof content==='string'?content.split('\n').map(l=>(kind==='delete'?'-':'+')+l).join('\n'):'');return{kind,diff,movePath:v?.move_path};}
export function diffStats(diff: string) { const lines=diff.split('\n'); return {added:lines.filter(l=>l.startsWith('+')&&!l.startsWith('+++')).length,removed:lines.filter(l=>l.startsWith('-')&&!l.startsWith('---')).length}; }
function patchFiles(patch: string) { const chunks=patch.split(/(?=\*\*\* (?:Add|Update|Delete) File: )/); return chunks.flatMap(c=>{ const m=c.match(/^\*\*\* (Add|Update|Delete) File: (.+)\r?\n/); return m?[{path:m[2],kind:m[1].toLowerCase(),diff:c,...diffStats(c)}]:[]; }); }
