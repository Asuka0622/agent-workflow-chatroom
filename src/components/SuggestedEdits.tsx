import React,{useState} from 'react';
import {proposals} from '../../shared/editProposals';
import type {ChatMessage} from '../../shared/types';
import {useI18n} from '../i18n';

export function SuggestedEdits({room,msg,parent}:{room:string;msg:ChatMessage;parent?:ChatMessage}){
  const {tr}=useI18n();
  const [feedback,setFeedback]=useState<Record<string,string>>({});
  const [busy,setBusy]=useState(false);
  const [applied,setApplied]=useState<string[]>([]);
  if(msg.status!=='done'||!parent?.attachments?.length||!msg.content.includes('workspace-edit'))return null;
  const items=proposals(msg.content).filter(e=>parent.attachments?.some(a=>a.workspaceFile===e.file));
  const files=[...new Set(items.map(e=>e.file))];
  const pending=files.filter(f=>!applied.includes(f));
  async function apply(selected:string[]){
    const file=selected.length===1?selected[0]:'';
    if(busy)return;
    setBusy(true);
    try{
      const response=await fetch('/api/runs/'+encodeURIComponent(room)+'/suggested-edit',{
        method:'POST',headers:{'Content-Type':'application/json','X-Relay-UI':'1'},
        body:JSON.stringify({messageId:msg.id,changes:selected.map(file=>({file,preview:JSON.stringify(items.filter(e=>e.file===file))}))})
      });
      const data=await response.json();
      if(!response.ok||!data.ok)throw Error(data.error||tr('未能应用','Not applied'));
      setApplied(old=>[...old,...selected]);
      setFeedback(old=>({...old,'':'',...Object.fromEntries(selected.map(f=>[f,tr('已写入工作区','Saved to workspace')]))}));
    }catch(e){setFeedback(old=>({...old,[file]:e instanceof Error?e.message:'未能应用'}))}
    finally{setBusy(false)}
  }
  return <>{files.map(file=><details key={file} className="proposal-review">
    <summary>{tr('预览修改','Review edits')} · {file}</summary>
    {items.filter(e=>e.file===file).map((e,i)=><div key={i}>
      <pre className="proposal-before">{e.before.split('\n').map(l=>'- '+l).join('\n')}</pre>
      <pre className="proposal-after">{e.after.split('\n').map(l=>'+ '+l).join('\n')}</pre>
    </div>)}
    {!applied.includes(file)&&<button type="button" className="btn btn-sm" disabled={busy} onClick={()=>void apply([file])}>{tr('确认写入此文件','Apply to this file')}</button>}
    <div role="status">{feedback[file]}</div>
  </details>)}
  {pending.length>1&&<details className="proposal-review">
    <summary>{tr('一起预览并写入','Review together')} · {pending.length}</summary>
    {pending.map(file=><section key={file}><strong>{file}</strong>
      {items.filter(e=>e.file===file).map((e,i)=><div key={i}>
        <pre className="proposal-before">{e.before}</pre>
        <pre className="proposal-after">{e.after}</pre>
      </div>)}</section>)}
    <button className="btn btn-sm" type="button" disabled={busy} onClick={()=>void apply(pending)}>
      {tr('确认写入','Apply')} {pending.length} {tr('个文件','files')}</button>
    <div role="status">{feedback['']}</div>
  </details>}</>;
}
