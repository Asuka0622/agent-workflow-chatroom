import React,{useEffect,useState} from 'react';
import {Flag,Check,Copy,Trash2} from 'lucide-react';
import {useI18n} from '../i18n';
import type {ChatMessage} from '../../shared/types';

const key='rinne.issue-log.v1';
const changed='rinne:issues';
type Issue={id:string;room:string;at:string;member:string;reason:string;details:string;note:string;resolved:boolean};
function list():Issue[]{
  const rows=JSON.parse(localStorage.getItem(key)||'[]');
  if(!Array.isArray(rows))throw Error('Invalid issue history');
  return rows;
}
function save(rows:Issue[]){
  localStorage.setItem(key,JSON.stringify(rows));
  window.dispatchEvent(new Event(changed));
}
function safe(text:string){
  return text.replace(/(?:https?:\/\/|[a-z]:[\\/]|\/Users\/|\/home\/)\S+/gi,'[…]')
    .replace(/(?:Bearer\s+|sk-|api[_ -]?key[=: ]+|token[=: ]+)\S+/gi,'***').slice(0,240);
}
type Props={room?:string;msg?:ChatMessage;reason?:string;details?:string;member?:string;onToast:(text:string)=>void;onView:()=>void};
export function RecordIssue({room='',msg,reason,details='',member,onToast,onView}:Props){
  const {tr}=useI18n();
  const summary=reason || (msg?.status==='error'?msg.content:tr('回复内容异常','Unexpected reply'));
  const id=room+'|'+(msg?.id||summary+'|'+details);
  const [stored,setStored]=useState('');
  function record(){
    try{
      const rows=list();
      if(rows.some(row=>row.id===id)){onView();return;}
      const logs=msg?.logs||[];
      const stages=['等待豆包','已确认桌面模型','已请求提交','已确认发送','已接单','正在回复','窗口正在切换','未自动重发'].filter(word=>logs.some(l=>l.includes(word)));
      const info=msg?[msg.createdAt,msg.id,msg.durationMs && (msg.durationMs/1000).toFixed(1)+'s',details,stages.join(' → ')].filter(Boolean).join(' · '):details;
      save([{id,room,at:new Date().toISOString(),member:safe(member||msg?.senderName||''),reason:safe(summary),details:safe(info),note:'',resolved:false},...rows]);
      setStored(id);
      onToast(tr('已记录 · 成员旁的扳手可查看','Saved in diagnostics'));
    }catch{onToast(tr('保存失败，请检查浏览器存储','Could not save. Check browser storage.'))}
  }
  return <button type="button" className="btn btn-sm issue-record" onClick={record}>
    {stored===id?<Check size={13}/>:<Flag size={13}/>}
    {stored===id?tr('查看记录','View log'):tr('记录问题','Log issue')}
  </button>;
}
export function IssueLog({onToast}:{onToast:(text:string)=>void}){
  const {tr}=useI18n();
  const [rows,setRows]=useState<Issue[]>([]);
  const [failed,setFailed]=useState(false);
  const [deleting,setDeleting]=useState('');
  useEffect(()=>{
    function read(){try{setRows(list());setFailed(false)}catch{setFailed(true)}}
    read();
    window.addEventListener(changed,read);
    window.addEventListener('storage',read);
    return ()=>{window.removeEventListener(changed,read);window.removeEventListener('storage',read)};
  },[]);
  function update(id:string,patch:Partial<Issue>|null){
    try{save(list().flatMap(r=>r.id!==id?[r]:patch?[{...r,...patch}]:[]))}
    catch{onToast(tr('未能保存修改','Changes not saved'))}
  }
  return <section className="diag-section issue-list">
    <strong>{tr('问题记录','Issue log')} · {rows.length}</strong>
    <small>{failed?tr('无法读取记录','Unable to read records'):tr('仅存于当前浏览器，不自动上传','Stored in this browser only')}</small>
    <div style={{maxHeight:'38vh',overflowY:'auto'}}>
      {rows.map(r=><details key={r.id}>
        <summary>{r.resolved?'✓ ':''}{r.member} · {r.reason}</summary>
        <small>{new Date(r.at).toLocaleString()} · {r.room}</small>
        <div>{r.details}</div>
        <input placeholder={tr('补充当时的操作或预期…','Add a note…')} value={r.note} maxLength={600}
          onChange={e=>update(r.id,{note:e.target.value})}/>
        <div className="issue-actions">
          <button className="btn btn-sm" onClick={()=>update(r.id,{resolved:!r.resolved})}>{r.resolved?tr('重新打开','Reopen'):tr('标为已解决','Resolve')}</button>
          <button className="btn btn-sm" onClick={async()=>{
            try{await navigator.clipboard.writeText([r.at,r.room,r.member,r.reason,r.details,r.note].filter(Boolean).join('\n'));onToast(tr('已复制记录','Copied'))}
            catch{onToast(tr('复制失败','Copy failed'))}
          }}><Copy size={12}/>{tr('复制记录','Copy')}</button>
          <button className="btn btn-sm" onClick={()=>{if(deleting===r.id)update(r.id,null);setDeleting(deleting===r.id?'':r.id)}}><Trash2 size={12}/>{deleting===r.id?tr('确认删除','Confirm'):tr('删除','Delete')}</button>
        </div>
      </details>)}
    </div>
  </section>;
}
