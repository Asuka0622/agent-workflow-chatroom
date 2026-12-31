import type { DesktopStatus } from '../shared/types';

import { desktopBlock } from '../shared/desktopBlock.js';
export { desktopBlock };

export async function readDesktopStatus(en: boolean): Promise<DesktopStatus> {
  const unavailable = (zh:string, english:string):DesktopStatus =>
    ({desktop:'unknown',editor:'none',error:en?english:zh});
  try {
    const res = await fetch('/api/doubao-desktop/status', {cache:'no-store',signal:AbortSignal.timeout(7000)});
    if (!res.ok) return unavailable('豆包状态接口异常（'+res.status+'），请重新检查','Desktop status error ('+res.status+'). Retry.');
    const data = await res.json();
    if (data && ['other','current','unknown'].includes(data.desktop) &&
        ['work','chat','none','draft','foreground','closed','minimized'].includes(data.editor)) return data;
  } catch {
    // A hung desktop probe does not mean the whole chat server is offline.
    try {
      const health = await fetch('/api/health',{cache:'no-store',signal:AbortSignal.timeout(3000)});
      if (health.ok && (await health.json()).ok)
        return unavailable('聊天室已连接，豆包状态检查未完成，请重新检查','Chat connected. Retry the desktop check.');
    } catch { /* Both requests failed. Keep the draft and let polling resume. */ }
    return unavailable('连不上本地聊天室。请双击项目里的 start.bat，启动后页面会自动重连。','Local chat unreachable. Run start.bat in the project. This page will reconnect.');
  }
  return unavailable('豆包状态数据异常，请重新检查','Invalid desktop status. Retry.');
}

// Called only on an explicit send. Passive status polling never changes windows.
export async function restoreForSend(status:DesktopStatus,en:boolean):Promise<DesktopStatus>{
  if(status.error || status.editor!=='minimized' || status.desktop!=='other')return status;
  try{
    const response=await fetch('/api/doubao-desktop/restore',{
      method:'POST',headers:{'Content-Type':'application/json','X-Relay-UI':'1'},
      body:'{}',signal:AbortSignal.timeout(18000)
    });
    const next:DesktopStatus=await response.json();
    if(response.ok && next.desktop==='other' && ['work','chat','draft','none','foreground','minimized'].includes(next.editor))return next;
    if(next.error)return {...status,error:next.error};
  }catch{ /* Keep the draft on timeout. */ }
  return {...status,error:en?'Could not confirm a background restore. Draft kept.':'未确认后台还原，已保留草稿'};
}

export function desktopBadge(s: DesktopStatus | undefined, otherOnly: boolean, en = false) {
  const t = (zh: string, english: string) => en ? english : zh;
  if (!s) return {label:t('检查中…','Checking…'),dot:'standby',detail:''};
  const detail = desktopBlock(s,otherOnly,en);
  if (!detail) return {label:t('可以发送','Ready')+(s.desktopNumber?' · '+t('桌面','Desktop ')+s.desktopNumber:''),dot:'idle',detail:s.currentModel || ''};
  const label = s.error ? t('检查失败','Check failed')
    : s.editor==='closed' ? t('未启动','Closed')
    : s.editor==='minimized' ? t('已最小化','Minimized')
    : s.editor==='draft' ? t('有草稿','Draft open')
    : s.editor==='none' ? (s.models?.length ? t('请收起菜单','Close menu') : t('未找到输入框','No editor'))
    : otherOnly && s.desktop==='current' ? t('需移到另一桌面','Move to another desktop')
    : otherOnly && s.desktop==='unknown' ? t('桌面未知','Desktop unknown')
    : t('请切回聊天室','Return to chat');
  return {label,dot:'standby',detail};
}
