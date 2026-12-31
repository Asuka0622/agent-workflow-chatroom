import {useEffect,useState} from 'react';
import {useI18n} from '../i18n';

export function VersionNotice({hasDraft}:{hasDraft:boolean}){
  const {tr}=useI18n();
  const [changed,setChanged]=useState(false);
  useEffect(()=>{
    const selector='script[type="module"][src*="/assets/index-"]';
    const current=document.querySelector(selector)?.getAttribute('src');
    if(!current||changed)return;
    let alive=true, checking=false;
    const check=async()=>{
      if(document.hidden||checking)return;
      checking=true;
      try{
        const res=await fetch('/',{cache:'no-store',signal:AbortSignal.timeout(5000)});
        if(!res.ok)return;
        const next=new DOMParser().parseFromString(await res.text(),'text/html').querySelector(selector)?.getAttribute('src');
        if(alive&&next&&next!==current)setChanged(true);
      }catch{/* Keep the current page during a restart. */}
      finally{checking=false}
    };
    const timer=setInterval(check,30000);
    window.addEventListener('focus',check);
    return ()=>{alive=false;clearInterval(timer);window.removeEventListener('focus',check)};
  },[changed]);
  if(!changed)return null;
  return <div role="status" style={{padding:'6px 12px',fontSize:12,textAlign:'center',background:'var(--bg-elevated)'}}>
    {hasDraft?tr('有新版本，请先处理草稿或当前任务再刷新','Update available. Finish drafts or tasks before refreshing.'):
      <button type="button" className="btn btn-sm" onClick={()=>window.location.reload()}>{tr('新版本已就绪，刷新使用','Refresh to update')}</button>}
  </div>;
}
