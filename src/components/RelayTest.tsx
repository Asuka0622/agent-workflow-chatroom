import React,{useState} from 'react';
import {useI18n} from '../i18n';

export function RelayTest({site,room,mode,model,otherOnly}:{site:'doubao'|'deepseek'|'desktop';room:string;mode:'work'|'chat';model:string;otherOnly:boolean}){
  const {tr}=useI18n();
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState('');
  const selection=JSON.stringify(site==='desktop'?[site,room,mode,model,otherOnly]:[site,room]);
  const [tested,setTested]=useState('');
  const run=async()=>{
    if(busy)return;
    setBusy(true);setResult('');setTested(selection);
    try{
      const desktop=site==='desktop';
      const res=await fetch(desktop?'/api/doubao-desktop/test':'/api/'+site+'/control',{
        method:'POST',headers:{'Content-Type':'application/json','X-Relay-UI':'1'},
        body:JSON.stringify(desktop?{room,mode,model,otherOnly}:{room,action:'test'}),
        signal:AbortSignal.timeout(170000)
      });
      const data=await res.json();
      setResult(data.message || data.error || tr('没有收到回复','No reply'));
    }catch{setResult(tr('未确认结果，请先查看原对话','Check the original chat before retrying'));}
    finally{setBusy(false);}
  };
  return <div style={{padding:'4px 8px',fontSize:12,overflowWrap:'anywhere'}}>
    <button type="button" className="btn btn-sm" disabled={busy||!room} onClick={()=>void run()}
      title={tr('发送「请只回复 OK」，可能消耗额度','Send one real test. May use quota.')}>
      {busy?tr('等待回复…','Waiting…'):tr('发送测试消息','Send test message')}
    </button>
    {result && tested===selection && <div role="status" style={{marginTop:6}}>{result}</div>}
  </div>;
}
