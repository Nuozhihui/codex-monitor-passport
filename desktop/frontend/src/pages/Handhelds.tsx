import { useEffect,useState } from 'react';
import { Alert,App,Button,Form,Input,InputNumber,Modal,Space,Switch,Table,Tag,Tabs } from 'antd';
import { SearchOutlined,LinkOutlined,PauseOutlined,PlayCircleOutlined,DisconnectOutlined } from '@ant-design/icons';
import type { HandheldDevice,LanStatus } from '../../../shared/types/Handheld';
import { useResource } from '../hooks/useResource';
import { api } from '../services/api';
import { refreshMonitor } from '../stores/monitor';
import { ErrorNote,Json,Panel,time } from '../components/common';

export function Handhelds(){
  const {data,error}=useResource<LanStatus>('/handhelds');
  const refresh=refreshMonitor;
  const {data:preview}=useResource('/handhelds/preview');
  const {message}=App.useApp();const [busy,setBusy]=useState(''),[form]=Form.useForm();
  const [protocol,setProtocol]=useState(''),[edited,setEdited]=useState(false);
  useEffect(()=>{if(data&&!edited)form.setFieldsValue(data.settings);},[data?.settings,edited]);
  const run=async(action:string,url:string,body?:unknown)=>{setBusy(action);try{const result=await api(url,{method:'POST',body:JSON.stringify(body??{})});await refresh();return result;}catch(e){message.error(String(e));}finally{setBusy('');}};
  const save=async(values:any)=>{setBusy('save');try{await api('/handhelds/settings',{method:'PUT',body:JSON.stringify(values)});setEdited(false);await refresh();message.success('局域网同步设置已保存');}catch(e){message.error(String(e));}finally{setBusy('');}};
  const pair=(d:HandheldDevice)=>void run(d.deviceId,'/handhelds/pair',{deviceId:d.deviceId});
  const states:Record<string,string>={sending:'正在发送请求',pending:'等待手持端确认',approved:'已配对',rejected:'手持端已拒绝',expired:'请求已超时',cancelled:'已取消',failed:'配对失败'};
  return <><div className="page-intro"><h1>FoloToy 手持设备</h1><p>同一局域网自动发现 AI Passport；电脑发起请求，手持端确认后开始同步。</p></div><ErrorNote error={error}/>
    {data?.storageError&&<Alert type="error" showIcon title={data.storageError} className="error-note"/>}
    <Alert type="info" showIcon title="首次配对请在手持端核对电脑名称和六位确认码，再按确认键。尚未确认的设备不会收到 Codex 数据。" description="当前使用局域网直连，无需 MQTT。该协议需手持固件实现，原厂固件不会自动支持。请在可信家庭或办公局域网使用。" className="error-note"/>
    <Tabs items={[
      {key:'devices',label:'发现与配对',children:<>
        <Panel title="局域网设备" eyebrow="AI PASSPORT · LAN" extra={<Button type="primary" icon={<SearchOutlined/>} disabled={!data?.settings.enabled||!!data?.storageError} loading={data?.scanning||busy==='scan'} onClick={()=>void run('scan','/handhelds/scan')}>扫描局域网</Button>}>
          <div className="handheld-scan-info"><span>本机：<b>{data?.pcName||'—'}</b></span><span>最近扫描：{time(data?.scannedAt)}</span><span>每 30 秒自动发现</span></div>
          <div className="handheld-interfaces">{data?.interfaces.map(i=><Tag key={i.address}>{i.name} · {i.address}</Tag>)}</div>
          {data?.scanError&&<Alert type="warning" showIcon title={data.scanError}/>}
          <Table rowKey="deviceId" size="small" pagination={false} dataSource={data?.discovered||[]} locale={{emptyText:data?.scanning?'正在等待手持设备回应…':'尚未发现设备。请确认设备 Wi-Fi、局域网配对功能和网段；访客网络或 AP 隔离可能阻止发现。'}} columns={[
            {title:'手持设备',render:(_,d:HandheldDevice)=><><strong>{d.name}</strong><div className="muted">{d.deviceId}</div></>},
            {title:'地址',render:(_,d:HandheldDevice)=><code>{d.address}:{d.port}</code>},
            {title:'固件',dataIndex:'firmware'},
            {title:'操作',render:(_,d:HandheldDevice)=>data?.paired.some(p=>p.deviceId===d.deviceId)?<Tag color="green">已配对</Tag>:<Button icon={<LinkOutlined/>} loading={busy===d.deviceId} disabled={data?.pending.some(p=>['pending','sending'].includes(p.state))} onClick={()=>pair(d)}>请求配对</Button>},
          ]}/>
        </Panel>
        {!!data?.pending.length&&<Panel title="配对请求"><div className="handheld-pairs">{[...data.pending].reverse().slice(0,4).map(p=><div key={p.requestId} className="handheld-pair"><div><b>{p.name}</b> <Tag color={p.state==='approved'?'green':p.state==='pending'?'gold':'default'}>{states[p.state]}</Tag><p className="muted">{p.error||(['pending','sending'].includes(p.state)?'请在设备上核对下方确认码，确认前不会同步数据。':'请求已结束。')}</p></div><div className="handheld-code" aria-label="配对确认码">{p.code}</div>{['pending','sending'].includes(p.state)&&<Space><span className="muted">{Math.max(0,Math.ceil((p.expiresAt-Date.now())/1000))} 秒</span><Button onClick={()=>void run('cancel','/handhelds/cancel',{requestId:p.requestId})}>取消</Button></Space>}</div>)}</div></Panel>}
        <Panel title="已配对设备" extra={<Tag>{data?.paired.length||0} / 8</Tag>}><Table rowKey="deviceId" pagination={false} dataSource={data?.paired||[]} locale={{emptyText:'等待完成第一次手持端确认'}} columns={[
          {title:'设备',render:(_,p)=><><b>{p.name}</b><div className="muted">{p.address}:{p.port}</div></>},
          {title:'同步状态',render:(_,p)=><><Tag color={p.paused?'default':p.connected?'green':'gold'}>{!data?.settings.enabled?'同步已关闭':p.paused?'已暂停':p.connected?'同步中':'等待连接'}</Tag>{p.lastError&&<div className="muted">{p.lastError}</div>}</>},
          {title:'最后确认',render:(_,p)=><>{time(p.lastSyncAt)}<div className="muted">{p.syncedPackets} 包 · {p.lastBytes} B</div></>},
          {title:'操作',render:(_,p)=><Space><Button size="small" icon={p.paused?<PlayCircleOutlined/>:<PauseOutlined/>} onClick={()=>void run('pause','/handhelds/pause',{deviceId:p.deviceId,paused:!p.paused})}>{p.paused?'恢复':'暂停'}</Button><Button danger size="small" icon={<DisconnectOutlined/>} onClick={()=>Modal.confirm({title:'解除与 '+p.name+' 的配对？',content:'电脑将立即停止发送。若设备离线，还需要在手持端手动删除该电脑。',onOk:async()=>{const r=await run('unpair','/handhelds/unpair',{deviceId:p.deviceId});if(r)message.info(r.remoteRevoked?'双方已解除配对':'电脑已解除；设备离线或未确认，请在设备上删除配对。');}})}>解除</Button></Space>},
        ]}/></Panel></>},
      {key:'settings',label:'同步设置',children:<Panel title="只同步到已确认的设备"><Form layout="vertical" form={form} onValuesChange={()=>setEdited(true)} onFinish={save} className="handheld-settings">
        <Form.Item name="enabled" label="启用局域网发现和同步" valuePropName="checked"><Switch/></Form.Item>
        <Form.Item name="includeText" label="同步任务标题和助手最新进展" valuePropName="checked" extra="关闭后仅发送任务代号和运行元信息。标题与进展可能含业务信息；不单独发送路径字段、命令正文或完整输出。"><Switch/></Form.Item>
        <div className="form-row"><Form.Item name="intervalMs" label="同步间隔 / 毫秒" rules={[{required:true}]}><InputNumber min={2000} max={60000} step={1000}/></Form.Item><Form.Item name="taskLimit" label="最多显示任务数" rules={[{required:true}]}><InputNumber min={1} max={8}/></Form.Item></div>
        <Form.Item name="sessionId" label="固定关注会话 ID" extra="留空时优先选择进行中或等待输入的会话，再按最近活动排序；与顶部页面筛选独立。"><Input allowClear/></Form.Item>
        <Button type="primary" htmlType="submit" loading={busy==='save'}>保存设置</Button>
      </Form></Panel>},
      {key:'preview',label:'同步数据预览',children:<Panel title="真实快照 · 配对后推送"><p className="muted">包含任务、进展、工具状态、用量和数据年龄；不是完整会话数据库。默认 4 个任务、3 秒一包，最大 16 KiB。</p><Json value={preview}/></Panel>},
      {key:'protocol',label:'手持端对接文档',children:<Panel title="FoloToy LAN v1"><p className="muted">源码根目录 HANDHELD_PROTOCOL.md 是双方统一的协议定义；可交给另一个窗口读取。</p><Button onClick={()=>void api('/handhelds/protocol').then(v=>setProtocol(v.text)).catch(e=>message.error(String(e)))}>读取完整对接文档</Button>{protocol&&<pre className="json-view handheld-protocol">{protocol}</pre>}</Panel>},
    ]}/>
  </>;
}
