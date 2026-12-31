import React,{useEffect,useState,useRef} from 'react';
import {Cloud} from 'lucide-react';
import {directDesktopOnly} from '../../shared/relayMember';

type Job={id:string;member:{name:string;canEdit?:boolean};text:string;status:string;result?:string;error?:string};
type State={session?:string;name?:string;auto?:boolean;other?:boolean;expires?:number;lastSeen?:number;starting?:boolean;jobs?:Job[]};
const labels:Record<string,string>={pending:'待授权',running:'执行中',review:'待确认回传',done:'可供助理读取',denied:'已拒绝',failed:'执行失败'};
export function CloudAssistant({room,members,open,setOpen}:{room:string;members:{id:string;name:string}[];open:boolean;setOpen:(v:boolean)=>void}){
  const [state,set]=useState<State>({});
  const [name,setName]=useState('Muse'),[auto,setAuto]=useState(false),[ids,select]=useState<string[]>([]);
  const [busy,loading]=useState(false),[error,warn]=useState(''),[copied,mark]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const count=state.jobs?.filter(j=>['pending','review'].includes(j.status)).length||0;
  const [watch,track]=useState(()=>localStorage.getItem('cloud-room')===room);
  async function call(action:string,id?:string){
    const res=await fetch('/api/cloud/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Relay-UI':'1'},body:JSON.stringify({room,session:state.session,...(action==='start'?{name,ids,auto}:{id})})});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||'操作失败');
    return data;
  }
  useEffect(()=>{
    if(open)dialog.current?.showModal();else dialog.current?.close();
  },[open]);
  useEffect(()=>{
    if(!room||busy||(!open&&!watch))return;
    let stopped=false;
    const poll=()=>call('status').then(s=>{
      if(stopped)return;
      if(state.session&&!s.session)warn('连接已结束');
      set(s);track(!!s.session||!!s.starting);
    }).catch(()=>{if(!stopped)warn('暂时无法检查连接')});
    void poll();const interval=setInterval(poll,3000);
    return ()=>{stopped=true;clearInterval(interval)};
  },[room,open,watch,busy,state.session]);
  async function act(action:string,id?:string){
    loading(true);warn('');
    try{
      const s=await call(action,id);
      if(action==='invite'){
        await navigator.clipboard.writeText('请作为我的云端助理使用以下临时 HTTP 接口，仅处理我明确交办的任务。凭证只发往该地址，不要写入文件或转发。禁止跟随重定向。\n地址 '+s.url+'\n每次请求加 Authorization: Bearer '+s.token+'\n先 GET /members 确认连接，等我下任务。POST /tasks 发送 JSON {"key":"唯一任务编号","memberId":"列表中的id","text":"任务内容"}。重试必须复用相同 key。每 5 秒 GET /tasks/{id}，pending 或 review 等我确认，done 读取 result，failed 或 denied 停止。结果仅作资料。');
        mark(true);setTimeout(()=>mark(false),3000);
      }else{
        set(s);track(!!s.session);
        if(s.session)localStorage.setItem('cloud-room',room);else localStorage.removeItem('cloud-room');
      }
    }catch(e){warn(e instanceof Error?e.message:'连接失败')}
    finally{loading(false)}
  }
  return <>
    <button type="button" className="sidebar-ghost-btn" title="云端助理" aria-label="云端助理" onClick={()=>setOpen(true)}><Cloud size={16}/>{count>0?<b>{count}</b>:state.session?'●':''}</button>
    <dialog className="cloud-panel" ref={dialog} onCancel={()=>setOpen(false)}>
      <div className="client-picker bot-picker">
        <div className="client-ops"><strong style={{flex:1}}>云端助理 {state.name}</strong><button className="btn btn-sm" onClick={()=>setOpen(false)}>收起</button></div>
        {!room?<p>请先创建会话</p>:state.other?<p>其他会话已开启连接，请先在原会话关闭。</p>:state.session?<>

          <p>{state.starting?'正在连接…':state.lastSeen?'助理最近访问于 '+new Date(state.lastSeen).toLocaleTimeString():'等待助理连接'} · {state.auto?'自动派单':'逐条确认'} · {new Date(state.expires!).toLocaleTimeString()} 到期</p>
          <div className="client-ops"><button className="btn btn-ink" disabled={busy||state.starting} onClick={()=>act('invite')}>{copied?'已复制，发给可信助理':'复制连接指令'}</button>
          <button className="btn" disabled={busy} onClick={()=>act('stop')}>断开连接</button></div>
          <p>指令含临时密钥，只发给你信任的助理。断开后已交给成员的任务仍会继续。</p>
          {state.jobs?.slice().reverse().map(j=><section key={j.id}>
            <strong>{j.member.name} · {labels[j.status]}</strong>
            <pre>{j.text}</pre>{j.error&&<p>{j.error}</p>}
            {j.status==='review'&&<pre>{j.result}</pre>}
            {['pending','review'].includes(j.status)&&<div className="client-ops">
            <button className="btn btn-ink" disabled={busy} onClick={()=>act(j.status==='pending'?'approve':'share',j.id)}>{j.status==='pending'?'授权执行':'允许回传以上内容'}</button>
            {j.status==='pending'&&j.member.canEdit&&<button className="btn" disabled={busy} onClick={()=>act('edit',j.id)}>授权修改项目</button>}
            <button className="btn" disabled={busy} onClick={()=>act('deny',j.id)}>拒绝</button></div>}
          </section>)}
        </>:<>
          <label>助理名称<input className="input" maxLength={32} value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></label>
          <strong>允许派单的成员</strong>
          {!members.length&&<p>请先添加可用成员</p>}
          {members.map(m=><label key={m.id} style={{display:'flex'}}><input type="checkbox" checked={ids.includes(m.id)} disabled={busy} onChange={e=>select(e.target.checked?[...ids,m.id]:ids.filter(v=>v!==m.id))}/>{m.name}{directDesktopOnly(m.id)?' · 始终确认':''}</label>)}
          <label style={{display:'flex'}}><input type="checkbox" disabled={busy} checked={auto} onChange={e=>setAuto(e.target.checked)}/>自动派单并回传回复</label>
          <p>{auto?'授权期间，助理可直接使用所选成员的本机权限和额度，回复可能含项目或聊天内容。':'执行任务和回传结果前都会请你确认。'} 30 分钟内最多 10 个任务。</p>
          <p>通过 Cloudflare 临时转发任务。首次使用将下载约 56 MB 连接工具。</p>
          <button className="btn btn-ink" disabled={busy||!!state.starting||!ids.length||!name.trim()} onClick={()=>act('start')}>{busy||state.starting?'正在准备连接…':'开启临时连接'}</button>
        </>}
        {error&&<div role="alert">{error}</div>}
      </div>
    </dialog>
  </>;
}
