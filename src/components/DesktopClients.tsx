import React,{useEffect,useState} from 'react';
import {Check, ChevronRight, RefreshCw} from 'lucide-react';
import {useI18n} from '../i18n';
import {readDesktopStatus} from '../desktopCheck';
import type {ConnectedAgent,DesktopStatus} from '../../shared/types';
import {RelayMembers} from './RelayMembers';
import {api} from '../api';

export type Inventory={state:string;apps:{name:string}[]};
export function DesktopClients({room,onBot,initialClient,inventory,desktop,onJoined,onBack}:{
  room:string;onBot?:(name:string)=>void;initialClient?:string;inventory?:Inventory;desktop?:ConnectedAgent;onJoined:(agent:ConnectedAgent)=>void;onBack:()=>void;
}){
  const {tr,isEn}=useI18n();
  const [updated,setUpdated]=useState<Inventory>();
  const [query,setQuery]=useState('');
  const [chosen,setChosen]=useState(initialClient||'');
  const [mode,setMode]=useState<'work'|'chat'>('work');
  const [state,setState]=useState<DesktopStatus>();
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [check,setCheck]=useState<{verified:boolean;model?:string;bindingId?:string}>();
  const [parent,setParent]=useState<ConnectedAgent>();
  const info=updated||inventory;
  const doubao=desktop?.online?desktop:parent;
  const apps=(info?.apps||[]).map(a=>a.name).filter(n=>n!=='豆包'&&n!=='Codex');
  const canCheck=(n:string)=>['Claude','WorkBuddy','ChatGPT','Kimi'].includes(n);
  const list=['豆包',...apps.filter(canCheck),...apps.filter(n=>!canCheck(n))];
  const matches=list.filter(n=>n.toLowerCase().includes(query.trim().toLowerCase()));
  const live=state?.mode===mode&&state.models?.length?state.models:undefined;
  const models=live||state?.catalog?.[mode]?.models||[];
  useEffect(()=>{
    let cancel=false;
    if(chosen==='豆包')void readDesktopStatus(isEn).then(s=>{if(!cancel)setState(s)});
    return ()=>{cancel=true};
  },[chosen,isEn]);
  async function run(action:string){
    if(busy)return;
    setBusy(action);setError('');
    try{
      if(action==='scan'){
        setUpdated((await api.checkProviders(true)).desktopApps||{state:'failed',apps:[]});return;
      }
      if(action==='doubao'){
        const result=desktop?await api.renameAgent(desktop.id,{online:true}):await api.joinDoubaoDesktop(room);
        setParent(result.agent);return;
      }
      const sync=action==='models';
      const joining=action==='manual'||action==='auto'||action==='connect';
      const result=await fetch(sync?'/api/doubao-desktop/models':'/api/desktop-clients/'+(action==='connect'?'connect':joining?'join':action),{
        method:'POST',headers:{'Content-Type':'application/json','X-Relay-UI':'1'},
        body:JSON.stringify(sync?{otherOnly:true}:{name:chosen,room,auto:action==='auto'||action==='connect',bindingId:check?.bindingId}),
        signal:AbortSignal.timeout((action==='test'||action==='connect')?145000:25000)
      });
      const data=await result.json();
      if(!result.ok||data.error)throw Error(data.error||tr('检查失败','Check failed'));
      if(sync){setState(data);if(!data.models?.length||data.mode!==mode)setError(tr('请在豆包切到对应模式后同步','Switch mode in Doubao before syncing'))}
      else if(joining)onJoined(data.agent);
      else setCheck(data);
    }catch(e){
      if(action==='check'||action==='test'||action==='connect')setCheck(undefined);
      setError(e instanceof Error?e.message:tr('操作失败','Action failed'));
    }finally{setBusy('')}
  }
  const workBuddy=chosen==='WorkBuddy';
  const checked=React.useRef('');
  useEffect(()=>{
    if(!workBuddy||!room){checked.current='';return}
    if(checked.current===room||busy)return;
    checked.current=room;
    void run('check');
  },[workBuddy,room,busy]);
  const supported=canCheck(chosen);
  return <div className="client-picker">
    {!room&&<div role='alert'>{tr('请先创建会话','Create a chat first')}</div>}
    {!chosen?<><div className="client-ops">
      <input type="search" className="input" value={query} onChange={e=>setQuery(e.target.value)} placeholder={tr('搜索桌面客户端','Search desktop apps')}/>
      <button className="btn btn-sm" disabled={!!busy} onClick={()=>void run('scan')}><RefreshCw size={13}/>{busy?tr('扫描中','Scanning'):tr('重新扫描','Rescan')}</button>
    </div>
    {onBot&&<button type="button" className="btn btn-sm" onClick={()=>onBot(query)}>{tr('查找其他应用或添加个人助理','Find other apps or assistants')}</button>}
    {matches.map(name=><button key={name} className="client-row" onClick={()=>{setChosen(name);setError('');setCheck(undefined)}}>
      <strong>{name}</strong><span>{name==='豆包'?tr('多选模型','Select models'):
        canCheck(name)?tr('检测收发','Check compatibility'):tr('手动转发','Manual')}</span><ChevronRight size={15}/>
    </button>)}
    {!info || info.state!=='ok'?<div role="status">{!info?tr('正在检测…','Scanning…'):tr('未能读取安装列表','Scan unavailable')}</div>:!matches.length?<div>{tr('没有匹配的客户端','No matching clients')}</div>:null}
    </>:<>
      <div className="client-ops"><button className="btn btn-sm" disabled={!!busy} onClick={()=>{setChosen('');setError('')}}>{tr('全部客户端','All clients')}</button><strong>{chosen}</strong></div>
      {chosen==='豆包'? !doubao?.online&&!models.length?
        <button className="btn btn-ink" disabled={!!busy||!room} onClick={()=>void run('doubao')}>{tr('加入豆包后选模型','Add Doubao to select models')}</button>:
        <>
          <div className="client-ops">
            {(['work','chat'] as const).map(m=><button key={m} disabled={!!busy} aria-pressed={mode===m}
              className={'btn btn-sm '+(m===mode?'btn-ink':'')} onClick={()=>{setMode(m);setError('')}}>{m==='work'?tr('工作模式','Work'):tr('对话模式','Chat')}</button>)}
            <button className="btn btn-sm" style={{marginLeft:'auto'}} disabled={!!busy||!doubao?.online||state?.editor==='closed'} onClick={()=>void run('models')}>{busy?tr('同步中…','Syncing…'):tr('同步模型','Sync models')}</button>
          </div>
          <small>{!state?tr('读取中…','Loading…'):models.length?(live?tr('当前选项','Live'):tr('上次同步','Last sync'))+' · '+models.length:tr('暂无选项，请同步模型','No choices yet. Sync models.')}</small>
          {state?.editor==='closed'&&<small>{tr('豆包未启动，可先添加模型。发送前请打开豆包。','Doubao is closed. Add now and open before sending.')}</small>}
          <RelayMembers key={mode} mode={mode} room={room} models={models} profiles={doubao?.relayProfiles} expanded
            beforeAdd={doubao?.online?undefined:async()=>{
              if(!room)throw Error(tr('请先创建会话','Create a chat first'));
              const result=desktop?await api.renameAgent(desktop.id,{online:true}):await api.joinDoubaoDesktop(room);
              setParent(result.agent);
            }}/>
        </>:<>
        {workBuddy?<div className="workbuddy-connect">
          <p>{tr('在另一虚拟桌面展开 WorkBuddy，选好模型并打开空白对话。','Open an empty WorkBuddy chat on another desktop and select your model.')}</p>
          {busy?<p role="status">{busy==='check'?tr('正在检测窗口…','Checking window…'):tr('正在验证并加入，请勿重复发送…','Verifying and joining…')}</p>:
            check?<><p role="status">{tr('已识别空白对话','Empty chat ready')} · {check.model||tr('使用当前模型','Current model')}</p>
            <button type="button" className="btn btn-ink" disabled={!room} onClick={()=>void run('connect')}>{tr('发送一次 OK 测试并入群','Send one OK test and join')}</button>
            <p>{tr('通过后仅自动接收你单独 @ 的文字。','Only your direct mentions will be forwarded.')}</p></>:
            <button type="button" disabled={!room} className="btn btn-sm" onClick={()=>void run('check')}>{tr('重新检测','Check again')}</button>}
        </div>:supported&&<><p>{tr('自动收发需要另一虚拟桌面上展开的空白对话。只发送你单独 @ 的文字。','Automatic replies require an empty chat on another desktop. Direct text only.')}</p>
          {check&&<div role="status"><Check size={14}/> {check.verified?tr('已收到 OK','OK received'):tr('已识别空白对话','Empty chat found')} {check.model}</div>}
          <div className="client-ops"><button disabled={!!busy||!room} className="btn btn-sm" onClick={()=>void run('check')}>{tr('检测窗口','Check window')}</button>
          {check&&<button className="btn btn-ink btn-sm" disabled={!!busy} onClick={()=>void run(check.verified?'auto':'test')}>{check.verified?tr('自动收发入群','Join automatically'):tr('发送一次 OK 测试','Send one OK test')}</button>}</div></>}
        {!workBuddy&&<p>{tr('手动转发时，复制本轮问题到客户端，再将回复粘贴回聊天室。','Copy the question to the app and paste its answer back.')}</p>}
        <button disabled={!!busy||!room} className="btn btn-sm" onClick={()=>void run('manual')}>{tr('以手动转发方式入群','Join manually')}</button>
        {!supported&&onBot&&<button type="button" className="btn btn-sm" onClick={()=>onBot(chosen)}>{tr('通过本机接口接入','Use local endpoint')}</button>}
        {!supported&&<button type="button" className="btn btn-sm" onClick={onBack}>{tr('使用 MCP 或文件桥接','Use MCP or file bridge')}</button>}
        {busy&&!workBuddy&&<span role="status">{busy==='test'?tr('等待回复，切勿重复发送','Waiting for reply'):tr('处理中…','Working…')}</span>}
      </>}
    </>}
    {error&&<div role="alert">{error}</div>}
  </div>;
}
