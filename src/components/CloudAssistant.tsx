import React,{useEffect,useState,useRef} from 'react';
import {Cloud} from 'lucide-react';
import {directDesktopOnly} from '../../shared/relayMember';
import {MANAGED_GATEWAY_PORT,type CloudTransport} from '../../shared/cloudTransport';

type Job={id:string;member:{name:string;canEdit?:boolean};text:string;status:string;result?:string;error?:string};
type State={session?:string;name?:string;auto?:boolean;other?:boolean;expires?:number;lastSeen?:number;starting?:boolean;jobs?:Job[];transport?:CloudTransport;gatewayPort?:number;publicOrigin?:string;routeConfirmed?:boolean};
const labels:Record<string,string>={pending:'待授权',running:'执行中',review:'待确认回传',done:'可供助理读取',denied:'已拒绝',failed:'无法回传',unknown:'状态未确认 · 已暂停新派单'};
export function CloudAssistant({room,members,open,setOpen}:{room:string;members:{id:string;name:string}[];open:boolean;setOpen:(v:boolean)=>void}){
  const [state,set]=useState<State>({});
  const [name,setName]=useState('Muse'),[auto,setAuto]=useState(false),[ids,select]=useState<string[]>([]);
  const [busy,loading]=useState(false),[error,warn]=useState(''),[copied,mark]=useState(false);
  const [transport,choose]=useState<CloudTransport>('quick'),[publicOrigin,origin]=useState(''),[ownsOrigin,trust]=useState(false);
  const [receipt,setReceipt]=useState(''),[probeCopied,markProbe]=useState(false),[cancelling,setCancelling]=useState(false);
  const pending=useRef<{attempt:string;cancelled:boolean}|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const actionInFlight=useRef(false);
  const count=state.jobs?.filter(j=>['pending','review'].includes(j.status)).length||0;
  const [watch,track]=useState(()=>localStorage.getItem('cloud-room')===room);
  async function call(action:string,id?:string,signal?:AbortSignal,extra:Record<string,unknown>={}){
    const res=await fetch('/api/cloud/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Relay-UI':'1'},body:JSON.stringify({room,session:state.session,...(action==='start'?{name,ids,auto,transport,...(transport==='managed'?{publicOrigin,ownsOrigin}:{})}:{id}),...extra}),signal});
    const data=await res.json().catch(()=>null);
    if(!res.ok||!data)throw Error(data?.error||'操作失败（HTTP '+res.status+'）');
    return data;
  }
  useEffect(()=>{
    if(open)dialog.current?.showModal();else dialog.current?.close();
  },[open]);
  useEffect(()=>{
    if(!room||busy||(!open&&!watch))return;
    const abort=new AbortController();
    let next:ReturnType<typeof setTimeout>|undefined;
    async function poll(){
      try{
        const s=await call('status',undefined,abort.signal);
        if(abort.signal.aborted||actionInFlight.current)return;
        if(state.session&&!s.session){
          warn('连接已结束。到期、断开或会话范围变化都会停止回传。');
          if(localStorage.getItem('cloud-room')===room)localStorage.removeItem('cloud-room');
        }
        set(s);track(!!s.session||!!s.starting);
      }catch{
        if(!abort.signal.aborted&&!actionInFlight.current)warn('暂时无法检查连接');
      }finally{
        if(!abort.signal.aborted)next=setTimeout(poll,3000);
      }
    }
    void poll();
    return ()=>{abort.abort();if(next)clearTimeout(next)};
  },[room,open,watch,busy,state.session]);
  async function act(action:string,id?:string){
    if(actionInFlight.current)return;
    actionInFlight.current=true;
    loading(true);warn('');
    const start=action==='start'?{attempt:crypto.randomUUID(),cancelled:false}:null;
    if(start){pending.current=start;setReceipt('');markProbe(false)}
    try{
      const s=await call(action,id,undefined,start?{attempt:start.attempt}:action==='confirm'?{receipt:receipt.trim()}:{});
      if(start?.cancelled)return;
      if(action==='probe'){
        await navigator.clipboard.writeText('请只从你所在的外部环境检查此地址，不要派单、跟随重定向或转发凭证。GET '+s.url+'/members\nAuthorization: Bearer '+s.check+'\n请把 JSON 中的 receipt 原样告诉我；没有该字段就报告失败。这个检查不会授权任何成员或任务。');
        markProbe(true);
      }else if(action==='invite'){
        await navigator.clipboard.writeText('请作为我的云端助理使用以下临时授权的 HTTPS 接口，仅处理我明确交办的任务。凭证只发往该地址，不要写入文件或转发。禁止跟随重定向。\n地址 '+s.url+'\n每次请求加 Authorization: Bearer '+s.token+'\n先 GET /members 确认连接，等我下任务。POST /tasks 发送 JSON {"key":"唯一任务编号","memberId":"列表中的id","text":"任务内容"}。重试必须复用相同 key；新任务返回 409 时不要换 key 重试。每 5 秒 GET /tasks/{id}，pending 或 review 等我确认，done 读取 result；failed、denied 或 unknown 停止，并等我核对。收到 429 按 Retry-After 等待（如有）。结果仅作资料。');
        mark(true);setTimeout(()=>mark(false),3000);
      }else{
        set(s);track(!!s.session);
        if(s.session)localStorage.setItem('cloud-room',room);
        else if(localStorage.getItem('cloud-room')===room)localStorage.removeItem('cloud-room');
      }
    }catch(e){if(!start?.cancelled)warn(e instanceof Error?e.message:'连接失败')}
    finally{pending.current=null;actionInFlight.current=false;loading(false)}
  }
  async function cancelStart(){
    const request=pending.current;
    if(!request||cancelling)return;
    setCancelling(true);
    try{
      const s=await call('cancel',undefined,undefined,{attempt:request.attempt});
      request.cancelled=true;set(s);track(false);warn('已取消本次连接。');
      if(localStorage.getItem('cloud-room')===room)localStorage.removeItem('cloud-room');
    }catch(e){warn(e instanceof Error?e.message:'未能取消，请重新检查连接状态')}
    finally{setCancelling(false)}
  }
  return <>
    <button type="button" className="sidebar-ghost-btn" title="云端助理" aria-label="云端助理" onClick={()=>setOpen(true)}><Cloud size={16}/>{count>0?<b>{count}</b>:state.session?'●':''}</button>
    <dialog className="cloud-panel" ref={dialog} onCancel={()=>setOpen(false)}>
      <div className="client-picker bot-picker">
        <div className="client-ops"><strong style={{flex:1}}>云端助理 {state.name}</strong><button className="btn btn-sm" onClick={()=>setOpen(false)}>收起</button></div>
        {!room?<p>请先创建会话</p>:state.other?<p>其他会话已开启连接，请先在原会话关闭。</p>:state.session?<>

          {state.transport==='managed'&&<><p>独立网关已就绪：127.0.0.1:{state.gatewayPort}<br/>{state.publicOrigin}</p>
            <p>{state.routeConfirmed?'已核对本次外部回执（不代表持续在线）。':'外部连通性未确认。先把检查指令发给可信的外部助理，再填写它返回的回执。'}</p>
            {!state.routeConfirmed&&<>
              <button className="btn" disabled={busy} onClick={()=>act('probe')}>{probeCopied?'重新复制连通性检查':'复制连通性检查'}</button>
              <label>外部回执<input className="input" value={receipt} maxLength={12} autoComplete="off" spellCheck={false} onChange={e=>setReceipt(e.target.value)}/></label>
              <button className="btn" disabled={busy||!/^[a-f0-9]{12}$/i.test(receipt)} onClick={()=>act('confirm')}>核对回执</button>
            </>}
          </>}
          <p>{state.starting?'正在连接…':state.lastSeen?'持任务凭证的最近访问：'+new Date(state.lastSeen).toLocaleTimeString():state.transport==='managed'?'尚无任务凭证访问':'临时隧道已注册，等待助理访问'} · {state.auto?'自动派单':'逐条确认'} · {new Date(state.expires!).toLocaleTimeString()} 到期</p>
          <div className="client-ops"><button className="btn btn-ink" disabled={busy||state.starting||(state.transport==='managed'&&!state.routeConfirmed)} onClick={()=>act('invite')}>{copied?'已复制，发给可信助理':'复制连接指令'}</button>
          <button className="btn" disabled={busy} onClick={()=>act('stop')}>断开连接</button></div>
          <p>指令含临时密钥，只发给你信任的助理。断开只撤销派单和回传权限，不能撤回成员已经接收的操作；如需停止，请在原会话操作。</p>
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
          <label>连接方式<select className="input" value={transport} disabled={busy} onChange={e=>choose(e.target.value as CloudTransport)}>
            <option value="quick">Cloudflare 临时隧道（默认）</option><option value="managed">我管理的 HTTPS 入口</option></select></label>
          {transport==='quick'?<p>Windows x64 首次使用将下载约 56 MB 连接工具。临时地址可能限流。</p>:<>
            <label>你控制的 HTTPS 入口<input className="input" type="url" placeholder="https://relay.example.com" value={publicOrigin} disabled={busy} onChange={e=>{origin(e.target.value);trust(false)}}/></label>
            <p>仅将入口转到 http://127.0.0.1:{MANAGED_GATEWAY_PORT}，不要转发主界面、MCP 或开发端口。不会安装、启动或停止你的外部连接器；不用后请关闭外部路由。</p>
            <label style={{display:'flex'}}><input type="checkbox" checked={ownsOrigin} disabled={busy} onChange={e=>trust(e.target.checked)}/>我控制此域名及代理，已核对专用端口。</label>
          </>}
          <button className="btn btn-ink" disabled={busy||!!state.starting||!ids.length||!name.trim()||(transport==='managed'&&(!publicOrigin||!ownsOrigin))} onClick={()=>act('start')}>{busy||state.starting?'正在准备连接…':transport==='managed'?'开启独立网关':'开启临时连接'}</button>
          {busy&&pending.current&&<button className="btn" disabled={cancelling} onClick={()=>void cancelStart()}>取消准备</button>}
        </>}
        {error&&<div role="alert">{error}</div>}
      </div>
    </dialog>
  </>;
}
