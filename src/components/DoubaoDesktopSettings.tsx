import {RelayMembers} from './RelayMembers';
import { desktopBlock } from '../desktopCheck';
import React, {useEffect, useState} from 'react';
import type {DesktopStatus, ChatSendPayload} from '../../shared/types';
import {useI18n} from '../i18n';

type Mode = NonNullable<ChatSendPayload['desktopMode']>;

export function DesktopRecovery({status,onStatus,disabled=false}:{
  status?:DesktopStatus; onStatus:(status:DesktopStatus)=>void; disabled?:boolean;
}){
  const {tr}=useI18n();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const action=status?.editor==='closed'?'launch':status?.editor==='minimized' && status.desktop==='other'?'restore':
    status?.desktop==='current' && !status.error && (status.editor==='work'||status.editor==='chat'||status.editor==='minimized')?'move':null;
  if(!action && !busy)return null;
  const recover=async()=>{
    if(!action||busy)return;
    setBusy(true);
    setError('');
    try {
      const res=await fetch('/api/doubao-desktop/'+action,{
        method:'POST',headers:{'Content-Type':'application/json','X-Relay-UI':'1'},
        body:'{}',signal:AbortSignal.timeout(25000)
      });
      const next:DesktopStatus=await res.json();
      if(!res.ok||next.error)throw new Error(next.error||tr('请重新检查','Please recheck'));
      onStatus(next);
    }catch(e){setError(e instanceof Error?e.message:tr('操作失败，请重试','Please retry'));}
    finally{setBusy(false);}
  };
  return <>
    <button className="btn btn-sm" type="button" disabled={busy||disabled} onClick={recover}
      title={action==='move'?tr('仅移动窗口，保留运行设置','Move window without changing settings'):action==='launch'?tr('启动豆包，不会发送消息','Launch without sending'):tr('仅恢复窗口，不会发送消息','Restore only. No messages will be sent.')}>
      {busy?tr('检查中…','Checking…'):action==='move'?tr('移到另一桌面','Move to another desktop'):action==='launch'?tr('启动（可能弹窗）','Launch (may appear)'):tr('后台还原','Restore in background')}
    </button>
    {error && <small role="alert">{error}</small>}
  </>;
}

export function DoubaoDesktopSettings({profiles,status,onStatus,mode,otherOnly,onMode,onOtherOnly,model,onModel}:{
  status?:DesktopStatus; onStatus:(next:DesktopStatus)=>void;
  model:string; onModel:(model:string)=>void;
  profiles?:import('../../shared/types').RelayProfile[];
  mode:Mode; otherOnly:boolean; onMode:(mode:Mode)=>void; onOtherOnly:(other:boolean)=>void;
}) {
  const {tr,isEn}=useI18n();
  const target=mode==='work'?'work':'chat';
  const [syncing,setSyncing]=useState(false);
  const [notice,setNotice]=useState('');
  const [manual,setManual]=useState(false);
  const [draft,setDraft]=useState('');
  const cache=status?.catalog?.[target];
  const live=status?.mode===target && status.models?.length ? status.models : undefined;
  const options=live || cache?.models || [];
  useEffect(()=>{setManual(false);setNotice('')},[target]);
  async function sync(){
    setSyncing(true);
    setNotice('');
    try {
      const result=await fetch('/api/doubao-desktop/models',{
        method:'POST',headers:{'Content-Type':'application/json','X-Relay-UI':'1'},
        body:JSON.stringify({otherOnly}),signal:AbortSignal.timeout(15000)
      });
      const data:DesktopStatus=await result.json();
      if(!result.ok || data.error)throw new Error(data.error || tr('同步失败','Sync failed'));
      onStatus(data);
      setNotice(data.mode===target && data.models?.length
        ? tr('已同步 '+data.models.length+' 项','Synced '+data.models.length+' choices')
        : tr('请先在豆包切到对应模式','Switch to the selected mode in Doubao'));
    } catch(e){setNotice(e instanceof Error?e.message:tr('同步失败','Sync failed'));}
    finally{setSyncing(false);}
  }
  const syncReason = !status ? tr('正在检查窗口…','Checking window…')
    : desktopBlock(status,otherOnly,isEn) || (status.mode && status.mode!==target
      ? tr('请先在豆包切到对应模式','Switch to the selected mode in Doubao') : '');
  const location=status?.desktopNumber?tr('桌面 ','Desktop ')+status.desktopNumber:status?.desktop==='other'?tr('另一虚拟桌面','Other desktop'):
    status?.desktop==='current'?tr('当前桌面','Current desktop'):tr('桌面未知','Desktop unknown');
  const detail=!status?tr('正在检查窗口…','Checking window…'):desktopBlock(status,otherOnly,isEn)||tr('可后台接单','Available in background');
  return <div style={{display:'grid',padding:8,gap:7,fontSize:12,lineHeight:1.45}}>
    <strong>{tr('桌面自动收发','Desktop relay')}</strong>
    <select aria-label={tr('豆包桌面模式','Doubao desktop mode')} style={{background:'var(--bg-elevated)',color:'inherit',padding:5,width:'100%'}}
      disabled={syncing} value={mode} onChange={e=>onMode(e.target.value as Mode)}>
      <option value="work">{tr('工作 · 仅我点名','Work · only me')}</option>
      <option value="chat">{tr('对话 · 仅我点名','Chat · only me')}</option>
      <option value="group">{tr('对话 · 允许成员接话','Chat · allow replies')}</option>
    </select>
    <small>{mode==='group'?tr('需你先点名，附本轮最近发言','Include recent replies after your mention'):tr('只发送你直接 @ 的文字','Only your direct mentions')}</small>
    <div style={{borderTop:'1px solid var(--border)',paddingTop:7,overflowWrap:'anywhere'}}>
      {status?.mode==='work'?tr('工作模式当前','Work model'):status?.mode==='chat'?tr('对话模式当前','Chat model'):tr('桌面当前','On desktop')} · <strong>{status?.currentModel || tr('暂未读取','Unknown')}</strong>
    </div>
    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:6}}>
      <small title={cache?new Date(cache.at).toLocaleString():undefined}>
        {live ? tr('当前菜单','Live menu') : cache ? tr('上次同步','Last sync') : tr('未同步','Not synced')}
        {options.length>0 && ' · '+options.length}
      </small>
      <button className="btn btn-sm" type="button" disabled={syncing || !!syncReason}
        title={syncReason || tr('读取豆包模型菜单，不切换模型','Read the desktop menu without switching models')}
        onClick={()=>void sync()}>{syncing?tr('同步中…','Syncing…'):tr('同步选项','Sync options')}</button>
    </div>
    {status && !desktopBlock(status,otherOnly,isEn) && syncReason
      ? <small role="status">{syncReason}</small>
      : notice && <small role="status">{notice}</small>}
    <label style={{display:'grid',gap:4}}>
      {tr('发送模型','Use for next task')}
      <select style={{background:'var(--bg-elevated)',color:'inherit',padding:5,width:'100%',minWidth:0}}
        value={manual?'__manual':model}
        onChange={e=>{
          const value=e.target.value;
          setManual(value==='__manual');
          if(value==='__manual')setDraft(model);
          if(value!=='__manual')onModel(value);
        }}>
        <option value="">{tr('跟随桌面版','Follow desktop')}</option>
        {Array.from(new Set([...options,model])).filter(Boolean).map(m=><option key={m} value={m}>{m}</option>)}
        <option value="__manual">{tr('指定其他模型…','Specify model…')}</option>
      </select>
    </label>
    {manual && <><input type="text" aria-label={tr('模型全名','Exact model name')} maxLength={80}
      placeholder={tr('输入桌面菜单中的全名','Exact menu entry')} value={draft}
      style={{minWidth:0,width:'100%',boxSizing:'border-box',padding:5,background:'var(--bg-elevated)',color:'inherit',border:'1px solid var(--border-strong)'}}
      onChange={e=>setDraft(e.target.value)}/>
      <button type="button" className="btn btn-sm" disabled={!draft.trim()} onClick={()=>{onModel(draft.trim());setManual(false)}}>{tr('保存选择','Save selection')}</button></>}
    <label style={{display:'flex',alignItems:'center',gap:5}}>
      <input type="checkbox" disabled={syncing} checked={otherOnly} onChange={e=>onOtherOnly(e.target.checked)}/>
      {tr('仅允许在另一桌面接单','Only on another desktop')}
    </label>
    <RelayMembers key={target} profiles={profiles} mode={target} models={options}/>
    <DesktopRecovery status={status} onStatus={onStatus} disabled={syncing}/>
    <div role="status" style={{opacity:0.82}}>{status && location+' · '}{detail}</div>
  </div>;
}
