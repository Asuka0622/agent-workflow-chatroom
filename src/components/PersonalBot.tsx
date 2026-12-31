import React,{useEffect,useState} from 'react';
import type {ConnectedAgent} from '../../shared/types';
import {useI18n} from '../i18n';
import type {Inventory} from './DesktopClients';

export function PersonalBot({room,initialName,inventory,onJoined,openClient,openBridge,openPool}:{
  room:string;initialName?:string;inventory?:Inventory;onJoined:(a:ConnectedAgent)=>void;openClient:(name:string)=>void;
  openBridge:()=>void;openPool?:()=>void;
}){
  const {tr}=useI18n();
  const [query,setQuery]=useState(initialName||'');
  const [hits,setHits]=useState<string[]>([]);
  const [url,setUrl]=useState('');
  const [auto,setAuto]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [scanning,setScanning]=useState(false);
  const name=query.trim();
  const headers={'Content-Type':'application/json','X-Relay-UI':'1'};
  const installed=inventory?.apps.map(a=>a.name)||[];
  const found=installed.find(n=>n.toLowerCase()===name.toLowerCase());
  const choices=[...new Set([...installed,...hits])].filter(n=>name&&n.toLowerCase().includes(name.toLowerCase())&&n.toLowerCase()!==name.toLowerCase()).slice(0,6);
  const canCheck=found&&['Kimi','ChatGPT','Claude','WorkBuddy','豆包'].includes(found);
  useEffect(()=>{
    setError('');setHits([]);setScanning(false);
    if(!room||found||name.length<2)return;
    const c=new AbortController();
    setScanning(true);
    const timer=setTimeout(async()=>{
      try{
        const res=await fetch('/api/desktop-clients/find',{method:'POST',headers,signal:c.signal,body:JSON.stringify({room,name})});
        if(!res.ok)throw Error();
        const data=await res.json();
        if(!c.signal.aborted)setHits(data.names);
      }catch{if(!c.signal.aborted)setError(tr('本机扫描失败，仍可填写名称','Scan failed. You can still enter a name.'))}
      finally{if(!c.signal.aborted)setScanning(false)}
    },350);
    return ()=>{clearTimeout(timer);c.abort()};
  },[name,room,found]);
  const choose=(value:string)=>{setQuery(value);setUrl('');setError('')};
  async function join(){
    setBusy(true);setError('');
    try{
      const res=await fetch('/api/desktop-clients/bot',{method:'POST',headers,body:JSON.stringify({name,room,url:auto?url.trim():undefined})});
      const data=await res.json();
      if(!res.ok)throw Error(data.error||tr('未能加入','Could not join'));
      onJoined(data.agent);
    }catch(e){setError(e instanceof Error?e.message:'Error')}
    finally{setBusy(false)}
  }
  return <div className="client-picker bot-picker">
    <label>{tr('助理名称','Assistant name')}
      <input className="input" autoFocus maxLength={40} disabled={busy} placeholder={tr('搜索本机应用，或填写任意助理名称','Search apps or name an assistant')} value={query} onChange={e=>choose(e.target.value)}/>
    </label>
    <div className="client-ops">{(name?choices:['Dot','Gerkbot','Muse','小豆','Grok','Kimi','千问']).map(n=>
      <button type="button" key={n} disabled={busy} className="btn btn-sm" onClick={()=>choose(n)}>{n}</button>)}</div>
    {name&&<>
      <p role="status">{scanning?tr('正在查找本机应用…','Searching…'):found||hits.some(n=>n.toLowerCase()===name.toLowerCase())?tr('本机已找到同名应用','Matching app found'):tr('未发现同名应用，可单独接入助理','No matching app. You can still connect an assistant.')}</p>
      {canCheck&&<button type="button" disabled={busy} className="btn btn-sm" onClick={()=>openClient(found)}>{tr('检测桌面收发','Check desktop app')}</button>}
      <div className="client-ops">
        {[true,false].map(a=><button key={String(a)} type="button" disabled={busy} className={'btn btn-sm '+(auto===a?'btn-ink':'')} aria-pressed={auto===a} onClick={()=>{setAuto(a);setError('')}}>{a?tr('本机接口','Local API'):tr('手动转发','Manual transfer')}</button>)}
      </div>
      {auto?<><input className="input" aria-label={tr('本机接口地址','Local endpoint')} value={url} disabled={busy} placeholder="http://127.0.0.1:8080/chat" onChange={e=>setUrl(e.target.value)}/>
        <p>{tr('仅在你单独 @ 时，向该接口发送本轮文字和附件摘录。加入时不发消息。','Only direct mentions send this turn’s text and excerpts. No message on join.')}</p>
        <details><summary>{tr('接口格式','Request format')}</summary><code>{'POST {"prompt":"…"} → {"reply":"…"}'}</code></details></>:
        <p>{tr('复制问题到助理，再将回复粘贴回来。不会自动操作客户端。','Copy the question and paste the reply back.')}</p>}
      <button type="button" className="btn btn-ink" disabled={busy||!room||(auto&&!url.trim())} onClick={()=>void join()}>{auto?tr('添加接口成员','Add API member'):tr('以手动转发方式入群','Join manually')}</button>
    </>}
    {!room&&<p>{tr('请先创建会话','Create a chat first')}</p>}
    {error&&<div role="alert">{error}</div>}
    <div className="client-ops">
      {openPool&&<button type="button" disabled={busy} className="btn btn-sm" onClick={openPool}>{tr('配置 API / CLI','Configure API / CLI')}</button>}
      <button type="button" disabled={busy} className="btn btn-sm" onClick={openBridge}>{tr('MCP / 文件桥接','MCP / file bridge')}</button>
    </div>
  </div>
}
