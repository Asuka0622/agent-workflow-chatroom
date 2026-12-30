import React, { useEffect, useState } from 'react';
import { useI18n } from '../i18n';

type State = { observed?:string; stale?: boolean; models?: string[]; model?: string; connected: boolean; ready: boolean; other: boolean; phase: string; folder: string };
async function request(site: string, room: string, action: string, model?: string) {
  const res = await fetch('/api/'+site+'/control', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Relay-UI': '1' },
    signal: action === 'status' ? AbortSignal.timeout(4000) : undefined,
    body: JSON.stringify({ room, action, model }),
  });
  if (!res.ok) throw new Error('服务连接失败');
  return res.json();
}

export function DoubaoPanel({ room,site }: { room: string; site:'deepseek'|'doubao' }) {
  const name = site === 'deepseek' ? 'DeepSeek' : '豆包';
  const { tr } = useI18n();
  const [state, setState] = useState<State>();
  const [code, setCode] = useState('');
  const [hint, setHint] = useState('');
  const [launching, setLaunching] = useState(false);
  useEffect(() => {
    if (!launching) return;
    const timer = setTimeout(() => setLaunching(false), 18000);
    return () => clearTimeout(timer);
  }, [launching]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    async function refresh() {
      try {
        const status = await request(site, room, 'status');
        if (!alive) return;
        setState(status);
        if (status.connected) { setLaunching(false); setCode(''); setHint(''); }
      } catch { if (alive) setState(undefined); }
    }
    void refresh();
    const id = setInterval(refresh, 2500);
    return () => { alive = false; clearInterval(id); };
  }, [room,site]);
  useEffect(() => {
    if (!code) return;
    const id = setTimeout(() => { setCode(''); setHint(''); }, 300000);
    return () => clearTimeout(id);
  }, [code]);
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setHint(tr('已复制', 'Copied')); }
    catch { setHint(tr('请选中文字手动复制', 'Select and copy manually')); }
  };
  async function change(action: string) {
    setBusy(true);
    try {
      const next = await request(site, room, action);
      setLaunching(!!next.launched);
      setCode(next.code || '');
      setHint('');
      setState(await request(site, room, 'status'));
    } catch { setHint(tr('连接失败，请检查本地服务和房间状态', 'Check your local server and room')); }
    finally { setBusy(false); }
  }
  return <div className="invite-step-box">
    <div className="invite-step-head"><strong>{name + tr(' 网页版', ' Web')}</strong>
      <span role="status">{state?.connected ? state.phase || (state.ready ? tr('可以发送', 'Ready') : tr('待登录 · 请在 Edge 打开网页', 'Waiting for sign-in')) : tr('未连接', 'Offline')}</span>
    </div>
    <p>{tr('连接期间复用该成员的对话页。页面关闭、切换对话或有草稿时另开新页。点名两位成员并说「你俩聊聊」，它们会轮流发言。', 'Reuses the conversation while connected. A closed page, changed conversation or draft starts a fresh tab. Mention two members and ask them to talk to each other to alternate.')}</p>
    {state?.ready && site === 'deepseek' && <p>在输入框的「思考」菜单切换深度思考。当前网页没有独立的模型菜单。</p>}
    {state?.ready && site === 'doubao' && <label>网页当前：{state.observed || "暂未读取"} · 下次接单　<select value={state.model || ''} onChange={async e=>{
      const model=e.target.value;
      try { await request(site,room,'model',model);setState(await request(site,room,'status')); }
      catch { setHint('选择失败，请重新展开网页模型菜单'); }
    }}><option value="">跟随网页</option>{state.models?.map(m=><option key={m}>{m}</option>)}</select>
    {!state.models?.length && <p>在豆包新对话页展开模型菜单，读取可选项。</p>}</label>}
    {state?.connected ? <button type="button" className="btn btn-sm" disabled={busy} onClick={() => change('disconnect')}>{tr('断开并取消待办', 'Disconnect and cancel pending tasks')}</button>
      : !room ? <p>{tr('先创建或选择一个聊天室。', 'Create or select a room first.')}</p>
      : state?.other ? <p>{tr('已绑定其他房间，请先在原房间断开。', 'Disconnect from the other room first.')}</p>
      : <>
        <button className="btn btn-primary" type="button" disabled={busy || launching || !state} onClick={() => change('open')}>
          {launching ? tr('正在连接…', 'Connecting…') : tr('连接', 'Connect ') + name}
        </button>
        <p>{tr('自动打开独立 Edge 窗口，保留登录状态。', 'Opens a dedicated Edge window and keeps your sign-in.')}</p>
        <details><summary style={{cursor:'pointer'}}>{tr('其他浏览器或手动连接', 'Other browsers or manual setup')}</summary>
        <p>{tr('1. 在 Edge 或 Chrome 的扩展管理页开启开发者模式，选择「加载解压缩的扩展」，指定以下目录。', '1. Enable developer mode in Edge or Chrome extensions and load this unpacked folder.')}</p>
        <div style={{display:'flex', gap:8, alignItems:'center'}}><code style={{overflowWrap:'anywhere', flex:1}}>{state?.folder}</code>
          <button className="btn btn-sm" type="button" disabled={!state} onClick={() => state && copy(state.folder)}>{tr('复制路径','Copy path')}</button></div>
        <p>{tr('2. 登录网页，点击浏览器工具栏里的扩展，粘贴配对码。配对码 5 分钟内有效，仅限本机使用。', '2. Sign in and paste the local pairing code into the extension within five minutes.')}</p>
        <button type="button" className="btn btn-sm" disabled={!state || busy} onClick={() => change('invite')}>{code ? tr('重新生成','Regenerate') : tr('生成配对码','Generate code')}</button>
        {code && <> <button type="button" className="btn btn-sm" onClick={() => copy(code)}>{tr('复制配对码','Copy code')}</button><code style={{display:'block',overflowWrap:'anywhere',userSelect:'all'}}>{code}</code></>}
        </details>
      </>}
    <span role="status">{hint}</span>
  </div>;
}

export function WebMemberSettings({site,room,thinking,onThinking,flash}:{
  site:'doubao'|'deepseek'; room:string; thinking?:string;
  onThinking:(level:'default'|'on'|'off')=>Promise<void>; flash:(s:string)=>void;
}) {
  const {tr}=useI18n();
  const [status,setStatus]=useState<State | null>();
  const [saving,setSaving]=useState(false);
  useEffect(()=>{
    if(!room || saving)return;
    let active=true;
    let timer: number | undefined;
    const read=async()=>{
      try { const s=await request(site,room,'status'); if(active)setStatus(s); }
      catch { if(active)setStatus(null); }
      if(active) timer=window.setTimeout(read,2000);
    };
    void read();
    return ()=>{active=false;window.clearTimeout(timer);};
  },[site,room,saving]);
  const deep=site==='deepseek';
  const connected=status?.connected && !status.stale;
  if (!room || !connected) return (
    <div role="status" style={{padding:'6px 8px',fontSize:12,color:'var(--text-secondary)'}}>
      {!room ? tr('请先选择会话','Select a session first') :
       status === null ? tr('本地服务无响应，正在重试','Local service unavailable. Retrying…') :
       !status ? tr('正在获取网页状态','Checking status') :
       status.other ? tr('已连接其他会话','Connected to another session') :
       tr('连接后可调整设置','Connect to change settings')}
    </div>
  );
  return <label style={{display:'grid',gap:5,padding:'6px 8px',fontSize:12}}>
    {!deep && <span role="status">{tr('网页当前：','On page: ')}<strong>{connected && status?.observed || tr('暂未读取','Unknown')}</strong></span>}
    {deep?tr('深度思考','Deep thinking'):tr('下次接单使用','Next task')}
    <select style={{width:'100%',minWidth:0,padding:5,borderRadius:6,color:'inherit',background:'var(--bg-elevated)',border:'1px solid var(--border-strong)'}}
      disabled={!connected || saving}
      value={deep ? thinking || 'default' : status?.model || ''}
      onChange={async e=>{
        const value=e.target.value;
        setSaving(true);
        try {
          if(deep) await onThinking(value as 'default'|'on'|'off');
          else {
            await request(site,room,'model',value);
            setStatus(old=>old && {...old,model:value});
            flash(tr('豆包下次接单使用','Next Doubao task uses ')+(value || tr('网页默认模式','web default')));
          }
        }catch { flash(tr('切换失败，请重新展开网页模型菜单','Switch failed. Reopen the model menu.')); }
        finally {setSaving(false);}
      }}>
      <option value={deep?'default':''}>{tr('跟随网页','Follow web page')}</option>
      {deep ? <><option value="on">{tr('开启','On')}</option><option value="off">{tr('关闭','Off')}</option></> :
        [...new Set([...(status?.models || []),status?.model].filter(Boolean))].map(m=><option key={m} value={m}>{m}</option>)}
    </select>
    <small style={{opacity:.78,lineHeight:1.45}} role="status">{
      !deep && !status.models?.length ? tr('在豆包网页展开模型菜单，选项会自动同步。','Open the model menu in a new Doubao chat to sync options.') :
      tr('下次接单生效','Applies to the next task')}</small>
  </label>;
}
