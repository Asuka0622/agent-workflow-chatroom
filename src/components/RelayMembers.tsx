import React,{useState} from 'react';
import type {RelayProfile} from '../../shared/types';
import {useI18n} from '../i18n';

export function RelayMembers({mode,room,models,beforeAdd,profiles=[],expanded=false}:{
  beforeAdd?:()=>Promise<void>;expanded?:boolean; mode:RelayProfile['mode']; room?:string; models:string[]; profiles?:RelayProfile[];
}){
  const {tr}=useI18n();
  const [search,setSearch]=useState('');
  const [selected,setSelected]=useState<string[]>([]);
  const [added,setAdded]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const web=mode==='web'||mode==='thinking';
  const joined=(model:string)=>added.includes(model)||profiles.some(p=>p.mode===mode&&p.model===model);
  const choices=selected.filter(m=>models.includes(m)&&!joined(m));
  if(!models.length)return null;
  async function add(){
    if(busy||!choices.length)return;
    setBusy(true);
    try{
      await beforeAdd?.();
      const url=web?'/api/'+(mode==='thinking'?'deepseek':'doubao')+'/control':'/api/doubao-desktop/members';
      const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Relay-UI':'1'},
        body:JSON.stringify({action:'members',mode,room,models:choices})});
      const data=await res.json();
      if(!res.ok)throw Error(data.error||tr('添加失败','Unable to add'));
      setAdded(old=>[...old,...choices]);setSelected([]);setMessage(tr('已加入，可分别 @ 点名','Added. Mention each separately.'));
    }catch(e){setMessage(e instanceof Error?e.message:String(e));}
    finally{setBusy(false)}
  }
  const visible=[...new Set(models)].filter(m=>m.toLowerCase().includes(search.trim().toLowerCase()));
  return <details open={expanded||undefined} style={{fontSize:12,padding:'6px 8px'}}>
    <summary style={{display:expanded?"none":undefined,cursor:'pointer',fontWeight:600}}>{mode==='thinking'?tr('将模式加入群聊','Add modes'):tr('多选模型入群','Add several models')}</summary>
    {expanded&&models.length>6&&<input type="search" className="input" placeholder={tr('搜索模型','Search models')} value={search} onChange={e=>setSearch(e.target.value)}/>}
    {!visible.length&&<p>{tr('没有匹配的模型','No matching models')}</p>}
    <div style={{maxHeight:expanded?280:148,overflowY:'auto',margin:'6px 0'}}>
      {visible.map(m=><label key={m} style={{display:'flex',gap:5,padding:expanded?'8px 0':'5px 0',alignItems:'center'}}>
        <input type="checkbox" checked={joined(m)||choices.includes(m)} disabled={busy||joined(m)}
          onChange={e=>{setMessage('');setSelected(e.target.checked?[...choices,m]:choices.filter(x=>x!==m))}}/>
        {mode==='thinking'?(m==='on'?tr('深度思考','Deep thinking'):tr('普通对话','Normal')):m}
        {joined(m)&&<small>{tr('已加入','Joined')}</small>}
      </label>)}
    </div>
    <button type="button" className={expanded?"btn btn-ink":"btn btn-sm"} disabled={busy||!choices.length} onClick={()=>void add()}>{tr('加入群聊','Add to chat')} ({choices.length})</button>
    <div role="status">{message||tr('同一客户端按顺序回复','Replies are queued per client')}</div>
  </details>;
}
