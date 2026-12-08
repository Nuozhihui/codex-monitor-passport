import { useLayoutEffect,useMemo,useRef,useState } from 'react';
import { Alert,Button,Pagination,Segmented,Tag,Tree } from 'antd';
import { FileOutlined,FolderOutlined,DiffOutlined } from '@ant-design/icons';
import { DiffEditor,loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import 'monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution';
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution';
import 'monaco-editor/esm/vs/basic-languages/python/python.contribution';
import { useMonitor } from '../stores/monitor';
import { useResource } from '../hooks/useResource';
import { api,query } from '../services/api';
import { ErrorNote,NoData,Panel,time } from '../components/common';
(globalThis as any).MonacoEnvironment={getWorker:()=>new EditorWorker()};loader.config({monaco});
export function FileChanges(){
  const editorRef=useRef<monaco.editor.IStandaloneDiffEditor|null>(null);
  useLayoutEffect(()=>()=>{const editor=editorRef.current;if(editor){const models=editor.getModel();editor.setModel(null);models?.original.dispose();models?.modified.dispose();editorRef.current=null;}},[]);
  const sessionId=useMonitor(s=>s.selectedSession);const [page,setPage]=useState(1),[selected,setSelected]=useState(''),[view,setView]=useState('左右对比'),[projectDiff,setProjectDiff]=useState(''),[error,setError]=useState('');
  const {data,error:resourceError}=useResource('/files?'+query({sessionId,limit:50,offset:(page-1)*50}));const rows=data?.rows||[];
  const current=rows.find((r:any)=>r.id===selected)||rows[0];const p=current?.payload||{};const diff=projectDiff||p.diff||'';const fragments=useMemo(()=>patchFragments(diff),[diff]);
  const tree=useMemo(()=>buildTree(rows),[data]);
  const gitDiff=async()=>{if(!sessionId){setError('请先在顶部选择一个具体会话');return;}try{const r=await api(`/sessions/${encodeURIComponent(sessionId)}/diff`);setProjectDiff(r.diff);setView('Unified Diff');setError('');}catch(e){setError(String(e));}};
  return <><div className="page-intro"><h1>文件修改</h1><p>追踪来源明确的文件变更。每次修改保留独立记录，项目级变化另行标记。</p></div><ErrorNote error={error||resourceError}/><div className="diff-layout"><Panel title="变更记录" extra={<span className="quiet-tag">{data?.total||0} FILE EVENTS</span>}><div className="file-tree"><Tree showIcon defaultExpandAll treeData={tree} selectedKeys={current?[current.id]:[]} onSelect={keys=>{setSelected(String(keys[0]||''));setProjectDiff('');}}/></div><div className="pagination"><Pagination simple current={page} total={data?.total||0} pageSize={50} onChange={v=>{setPage(v);setSelected('');setProjectDiff('');}}/></div></Panel><Panel title={projectDiff?'项目级 Git 差异':p.path||'差异预览'} extra={<Button size="small" icon={<DiffOutlined/>} onClick={()=>void gitDiff()}>读取项目 Git Diff</Button>}>
    {current||projectDiff?<><div className="diff-meta"><Tag color="green">+{p.added||0}</Tag><Tag color="red">−{p.removed||0}</Tag><Tag>{projectDiff?'项目级 · 归属无法确认':p.applied?'工具记录已完成':'补丁意图 · 未确认应用'}</Tag><span className="muted">{time(current?.timestamp)}</span><Segmented size="small" value={view} onChange={v=>setView(String(v))} options={['左右对比','Unified Diff']}/></div>
      <Alert type="info" showIcon title={projectDiff?'Git 工作区包含其他来源的修改，不能全部归属于此任务。':'左右对比根据记录中的补丁片段生成；源记录未提供完整原文件，不能据此还原历史全文。'} className="diff-note"/>
      {view==='Unified Diff'?<pre className="unified-diff">{diff||'此记录未提供 Diff 正文'}</pre>:<DiffEditor height="560px" theme="vs-dark" language={language(p.path)} original={fragments.before} modified={fragments.after} keepCurrentOriginalModel keepCurrentModifiedModel onMount={editor=>{editorRef.current=editor;}} options={{readOnly:true,originalEditable:false,minimap:{enabled:false},fontSize:12,renderSideBySide:true,scrollBeyondLastLine:false,automaticLayout:true,wordWrap:'on'}}/>}
    </>:<NoData description="源记录尚未提供文件修改"/>}
  </Panel></div></>;
}
function buildTree(rows:any[]){const roots:any[]=[];for(const r of rows){const parts=String(r.payload.path||'unknown').replaceAll('\\','/').split('/').filter(Boolean);let level=roots;for(let i=0;i<parts.length;i++){if(i===parts.length-1)level.push({key:r.id,title:<span>{parts[i]} <small className="muted">{new Date(r.timestamp).toLocaleTimeString('zh-CN',{hour12:false})}</small></span>,icon:<FileOutlined/>});else{let folder=level.find(n=>n.folder===parts[i]);if(!folder){folder={key:parts.slice(0,i+1).join('/'),folder:parts[i],title:parts[i],icon:<FolderOutlined/>,children:[],selectable:false};level.push(folder);}level=folder.children;}}}return roots;}
function patchFragments(diff:string){const before:string[]=[],after:string[]=[];for(const l of diff.split('\n')){if(/^(diff |index |--- |\+\+\+ |@@|\*\*\*|\\ No newline)/.test(l))continue;if(l.startsWith('+'))after.push(l.slice(1));else if(l.startsWith('-'))before.push(l.slice(1));else{const s=l.startsWith(' ')?l.slice(1):l;before.push(s);after.push(s);}}return{before:before.join('\n'),after:after.join('\n')};}
function language(file=''){return /\.tsx?$/.test(file)?'typescript':/\.jsx?$/.test(file)?'javascript':/\.py$/.test(file)?'python':/\.json$/.test(file)?'json':'plaintext';}
