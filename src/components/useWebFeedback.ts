import { useEffect, useRef, useState } from 'react';
import type { ConnectedAgent } from '../../shared/types';
import { useI18n } from '../i18n';

type Site = 'doubao' | 'deepseek';
type Report = { connected?: boolean; ready?: boolean; phase?: string; other?: boolean; closed?: boolean; stale?: boolean };
type Feedback = { verify?:boolean; label: string; detail: string; dot: 'working'|'idle'|'standby'|'offline' };
type Target = { id: string; site: Site; room: string };
type Wake = { until: number; notified?: boolean; stage: 'opening'|'checking'|'found'|'failed' };
const nameOf = (site: Site) => site === 'doubao' ? '豆包' : 'DeepSeek';

async function control({ site, room }: Target, action: 'status'|'wake') {
  const r = await fetch('/api/' + site + '/control', {
    method: 'POST', headers: { 'Content-Type':'application/json', 'X-Relay-UI':'1' },
    body: JSON.stringify({ room, action }), signal: AbortSignal.timeout(action === 'wake' ? 12000 : 3500),
  });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

export function useWebFeedback(agents: ConnectedAgent[], room: string, flash: (message:string)=>void) {
  const {tr} = useI18n();
  const targets = JSON.stringify(agents.flatMap(a => {
    if(a.relayParent)return [];
    const site = /^(doubao|deepseek)-web-/.exec(a.id)?.[1];
    return site ? [{id:a.id,site,room:a.roomId || room}] : [];
  }));
  const [states,setStates] = useState<Record<string,Feedback>>({});
  const wakes = useRef(new Map<string,Wake>());
  const refresh = useRef(()=>{});
  const set = (id:string, next:Feedback) => setStates(prev=>{
    const old=prev[id];
    return old?.label===next.label && old.detail===next.detail && old.dot===next.dot ? prev : {...prev,[id]:next};
  });

  function describe(s:Report, w?:Wake): Feedback {
    const info = (label:string,dot:Feedback['dot'],detail=label) => ({label,dot,detail});
    if (s.other) return info(tr('已连其他房间','Other room'),'standby');
    if (s.closed || s.stale) return info(s.closed ? tr('网页已关闭','Page closed') : tr('连接中断','Disconnected'),'offline',tr('右键成员打开网页版后重新发送','Right-click to reopen, then resend'));
    if (s.phase?.includes('验证')) return {...info(tr('待真人验证','Verify'),'standby',s.phase),verify:true};
    if (s.phase?.includes('登录')) return info(tr('待登录','Sign in'),'standby',s.phase);
    if (s.phase?.includes('尚未看到本条消息') || s.phase?.includes('确认发送')) return info(tr('等待发送确认','Awaiting send confirmation'),'working',s.phase);
    if (s.phase?.includes('未确认')) return info(tr('本条结果未知','Result unknown'),'standby',s.phase);
    if (s.phase?.includes('等待完整内容')) return info(tr('接收回复中','Receiving reply'),'working',s.phase);
    if (s.phase && /无法|不可用/.test(s.phase)) return info(tr('需检查网页','Check page'),'standby',s.phase);
    if (s.phase) return info(tr('处理中','Working'),'working',s.phase);
    if (s.connected && s.ready) {
      const detail = w?.stage==='found' ? tr('已打开，可以发送','Opened and ready')
        : w ? tr('可以发送，窗口是否切到前台尚未确认','Ready, window focus unconfirmed')
        : tr('已连接，已检测到聊天输入框','Connected and chat input detected');
      return info(tr('可以发送','Ready'),'idle',detail);
    }
    if (w && Date.now() < w.until) return w.stage==='found'
      ? info(tr('已打开 · 检查中','Opened · Checking'),'working')
      : info(tr('等待网页响应','Checking page'),'working');
    if (w?.stage === 'failed') return info(tr('打开未确认','Unconfirmed'),'standby',tr('请检查浏览器后重试','Check the browser and retry'));
    if (w?.stage === 'found') return info(tr('已打开 · 未连接','Opened · Offline'),'standby',tr('已打开，未连接聊天室。请在「邀请模型入群 → 网页版」重新连接','Window found. Check sign-in and extension.'));
    if (w) return info(tr('未确认打开','Unconfirmed'),'standby',tr('没有收到网页回执，请检查浏览器后右键重试','No page confirmation. Check your browser and retry.'));
    if (s.connected) return info(tr('等待输入框','Waiting for input'),'standby',tr('扩展已连接，尚未检测到输入框','Connected, waiting for an editor'));
    return info(tr('未连接','Offline'),'offline',tr('右键打开网页版','Right-click to open web chat'));
  }

  useEffect(()=>{
    const list:Target[]=JSON.parse(targets);
    if(!list.length)return;
    let alive=true;
    const running=new Set<string>();
    const verifying=new Set<string>();
    async function check(target:Target) {
      const {id,site}=target;
      const w=wakes.current.get(id);
      if(w?.stage==='opening'||running.has(id))return;
      running.add(id);
      try {
        const report:Report=await control(target,'status');
        if(!alive || wakes.current.get(id)!==w)return;
        if(w?.stage==='failed' && Date.now()<w.until && !report.other)return;
        const next=describe(report,w);
        set(id,next);
        if(next.verify && !verifying.has(id)){
          verifying.add(id);
          if(!w)flash(nameOf(site)+' · '+next.detail);
        } else if(!next.verify) verifying.delete(id);
        if(w && !w.notified && (next.dot!=='working' || report.phase)) {
          if(report.connected && (report.ready || report.phase) || report.other) wakes.current.delete(id);
          else w.notified=true;
          flash(nameOf(site)+' · '+next.detail);
        } else if(w?.notified && report.ready && !report.stale) { wakes.current.delete(id); flash(nameOf(site)+' · '+next.detail); }
      } catch {
        if(alive && wakes.current.get(id)===w)set(id,{label:tr('状态未知','Unknown'),detail:tr('本地服务无响应','Local server unavailable'),dot:'offline'});
      } finally {running.delete(id);}
    }
    let tick=0;
    const update=()=>list.forEach(t=>void check(t));
    refresh.current=update;
    update();
    const timer=setInterval(()=>{
      tick++;
      for(const t of list) if(tick%2===0 || (wakes.current.get(t.id)?.until || 0)>Date.now())void check(t);
    },600);
    window.addEventListener('focus',update);
    return ()=>{alive=false;clearInterval(timer);window.removeEventListener('focus',update);refresh.current=()=>{};};
  },[targets,flash,tr]);

  async function open(target:Target) {
    const {id,site}=target;
    if(wakes.current.get(id)?.stage==='opening')return;
    const label=tr('正在打开…','Opening…');
    const name=nameOf(site);
    wakes.current.set(id,{stage:'opening',until:Infinity});
    set(id,{label,detail:label,dot:'working'});
    flash(name+' · '+label);
    try {
      const reply=await control(target,'wake');
      const found=reply.focused||reply.reused;
      wakes.current.set(id,{stage:found?'found':'checking',until:Date.now()+11000});
      const text=found?tr('已找到窗口，检查连接中','Window found, checking connection'):tr('已请求打开，等待网页响应','Launch requested, checking connection');
      set(id,{label:text.split('，')[0],detail:text,dot:'working'});
      refresh.current();
    } catch(e) {
      const detail=e instanceof Error && e.message==='409'?tr('已连接其他房间','Connected to another room'):tr('未能确认打开，请检查浏览器后重试','Cannot confirm launch. Check your browser and retry.');
      wakes.current.set(id,{stage:'failed',notified:true,until:Date.now()+8000});
      set(id,{label:tr('打开未确认','Unconfirmed'),detail,dot:'standby'});
      flash(name+' · '+detail);
    }
  }
  function openMember(id:string) {
    const site=/^(doubao|deepseek)-web-/.exec(id)?.[1] as Site | undefined;
    if (site && room) return open({id,site,room});
  }
  const shared={...states};
  for(const a of agents)if(a.relayParent && states[a.relayParent])shared[a.id]=states[a.relayParent];
  return {states:shared,open,openMember};
}
