// What RINNE can do besides talking: send a message to members, open a room, watch a room, run a
// daily task, stop a room's replies. She proposes actions in her reply; the costly ones (send, stop,
// schedule) wait for the user's OK, the free and reversible ones run at once.
import crypto from 'node:crypto';
import type {
  AssistantAction,
  AssistantSchedule,
  AssistantState,
  AssistantWatch,
  WorkflowRun,
} from '../shared/types.js';
import { isCodexSetupName, isCodexSetupProvider } from '../shared/providerModels.js';
import { agentHub } from './agentHub.js';
import { engine } from './engine.js';
import { loadProviders } from './store.js';

export const NEEDS_OK: AssistantAction['type'][] = ['send', 'stop', 'schedule'];
export const MAX_SCHEDULES = 3;
export const MAX_WATCHES = 10;

/** Members she may address: id and display name. */
export function assistantMembers(): Array<{ id: string; name: string; kind: string }> {
  const list: Array<{ id: string; name: string; kind: string }> = [];
  for (const p of loadProviders()) {
    if (p.offline || isCodexSetupProvider(p)) continue;
    list.push({ id: p.id, name: p.shortName, kind: p.connectionType && p.connectionType !== 'cli' ? 'API' : '订阅 CLI' });
  }
  for (const a of agentHub.listAgents()) {
    if (!a.online || isCodexSetupName(a.modelName || a.name) || list.some((m) => m.id === a.id)) continue;
    list.push({ id: a.id, name: a.name, kind: '外接 Agent' });
  }
  return list;
}

const roomTitle = (runs: WorkflowRun[], id?: string) => runs.find((r) => r.id === id)?.title;
const WATCH_LABEL: Record<AssistantWatch['watchFor'], string> = {
  error: '出错',
  done: '做完',
  approval: '等你拍板',
  any: '出错、做完或等你拍板',
};

/**
 * Take the 【动作】{json} lines out of her reply and turn them into checked actions. Anything that does
 * not make sense (unknown room or member, bad time) becomes a failed action that says why.
 */
export function parseActions(reply: string, runs: WorkflowRun[]): { text: string; actions: AssistantAction[] } {
  const members = assistantMembers();
  const actions: AssistantAction[] = [];
  const kept: string[] = [];
  for (const line of reply.split('\n')) {
    const m = line.match(/^\s*【动作】\s*(\{.*\})\s*$/);
    if (!m) {
      kept.push(line);
      continue;
    }
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(m[1]) as Record<string, unknown>;
    } catch {
      actions.push({ type: 'open', status: 'failed', summary: '一个动作', result: '她写的动作格式不对，没执行' });
      continue;
    }
    actions.push(checkAction(raw, runs, members));
  }
  return { text: kept.join('\n').trim(), actions };
}

function checkAction(raw: Record<string, unknown>, runs: WorkflowRun[], members: ReturnType<typeof assistantMembers>): AssistantAction {
  const type = String(raw.type || '') as AssistantAction['type'];
  const roomId = typeof raw.room === 'string' ? raw.room.trim() : undefined;
  const title = roomTitle(runs, roomId);
  const fail = (summary: string, why: string): AssistantAction => ({ type, roomId, status: 'failed', summary, result: why });
  const needRoom = (summary: string) => (title ? null : fail(summary, `找不到房间 ${roomId || '（没写）'}`));
  // every valid action starts proposed; the ones that need no OK are run right after
  const status: AssistantAction['status'] = 'proposed';

  switch (type) {
    case 'send': {
      const ids = Array.isArray(raw.members) ? raw.members.map(String) : [];
      const picked = ids.map((id) => members.find((x) => x.id === id || x.name === id));
      const content = String(raw.content || '').trim();
      const isNew = roomId === 'new';
      const where = isNew ? `新房间「${String(raw.title || '新协作会话').slice(0, 40)}」` : `「${title}」`;
      if (!isNew && !title) return fail('发消息', `找不到房间 ${roomId || '（没写）'}`);
      if (!content) return fail(`在${where}发消息`, '没写要发什么');
      const unknown = ids.filter((_, i) => !picked[i]);
      if (!ids.length || unknown.length) return fail(`在${where}发消息`, ids.length ? `没有这些成员：${unknown.join('、')}` : '没说发给谁');
      const editMode = raw.editMode === true;
      const relay = Math.max(0, Math.min(10, Math.floor(Number(raw.relay) || 0)));
      return {
        type,
        roomId,
        title: isNew ? String(raw.title || '新协作会话').slice(0, 40) : undefined,
        members: picked.map((p) => p!.id),
        content,
        editMode,
        relay,
        status,
        summary: `在${where}发给 ${picked.map((p) => p!.name).join('、')}${editMode ? '（改文件模式）' : ''}${relay ? `，允许互聊 ${relay} 轮` : ''}`,
      };
    }
    case 'open':
      return needRoom('打开房间') || { type, roomId, status, summary: `打开「${title}」`, openRoomId: roomId };
    case 'stop':
      return needRoom('停下房间里的回复') || { type, roomId, status, summary: `停下「${title}」里正在进行的回复和互聊` };
    case 'watch': {
      const watchFor = (['error', 'done', 'approval', 'any'] as const).find((w) => w === raw.for) || 'any';
      return needRoom('盯房间') || { type, roomId, watchFor, status, summary: `盯着「${title}」，${WATCH_LABEL[watchFor]}时叫你` };
    }
    case 'unwatch':
      return needRoom('不再盯房间') || { type, roomId, status, summary: `不再盯「${title}」` };
    case 'schedule': {
      const time = String(raw.time || '').trim();
      const task = String(raw.task || '').trim().slice(0, 300);
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(time)) return fail('定时任务', `时间要写成 时:分，比如 09:00（她写的是 ${time || '空'}）`);
      if (!task) return fail('定时任务', '没写到点要做什么');
      const hhmm = time.padStart(5, '0');
      return { type, time: hhmm, task, status, summary: `每天 ${hhmm}：${task}（每次会调用一次模型）` };
    }
    case 'unschedule': {
      const id = String(raw.id || '');
      return { type, scheduleId: id, status, summary: `取消定时任务 ${id}` };
    }
    default:
      return { type: 'open', status: 'failed', summary: '一个动作', result: `不认识的动作 ${type || '（没写）'}` };
  }
}

/** Run one action. Mutates `state` (watches, schedules) and the action's status/result. */
export async function runAction(
  action: AssistantAction,
  state: AssistantState,
  runs: WorkflowRun[],
  ctx: { activeRoomId?: string } = {},
): Promise<void> {
  try {
    switch (action.type) {
      case 'send': {
        let roomId = action.roomId!;
        if (roomId === 'new') {
          const base = runs.find((r) => r.id === ctx.activeRoomId) || [...runs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
          const run = engine.createAndStartRun({
            title: action.title || '新协作会话',
            requirement: '',
            repoPath: base?.repoPath || process.cwd(),
            executionMode: 'real',
            startWorkflow: false,
          });
          roomId = run.id;
        }
        await engine.sendChatMessage(roomId, {
          content: action.content!,
          targetProviderIds: action.members,
          editMode: action.editMode,
          autoRelayMaxRounds: action.relay || 0,
        });
        action.openRoomId = roomId;
        action.result = '已发出';
        break;
      }
      case 'open':
        action.openRoomId = action.roomId;
        action.result = '已打开';
        break;
      case 'stop':
        engine.abortRun(action.roomId!);
        action.result = '已停下';
        break;
      case 'watch': {
        const existing = state.watches.find((w) => w.roomId === action.roomId);
        if (existing) {
          existing.watchFor = action.watchFor || 'any';
          existing.since = new Date().toISOString();
        } else {
          if (state.watches.length >= MAX_WATCHES) throw new Error(`最多同时盯 ${MAX_WATCHES} 个房间`);
          state.watches.push({
            id: crypto.randomUUID().slice(0, 8),
            roomId: action.roomId!,
            roomTitle: roomTitle(runs, action.roomId) || action.roomId!,
            watchFor: action.watchFor || 'any',
            since: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          });
        }
        action.result = '开始盯了';
        break;
      }
      case 'unwatch':
        state.watches = state.watches.filter((w) => w.roomId !== action.roomId);
        action.result = '不盯了';
        break;
      case 'schedule':
        if (state.schedules.length >= MAX_SCHEDULES) throw new Error(`最多 ${MAX_SCHEDULES} 个定时任务，先取消一个`);
        {
          // set after today's time has passed: it starts tomorrow instead of running right away
          const now = new Date();
          state.schedules.push({
            id: crypto.randomUUID().slice(0, 6),
            time: action.time!,
            task: action.task!,
            lastRunDate: action.time! <= localHHMM(now) ? localDate(now) : undefined,
            createdAt: now.toISOString(),
          });
        }
        action.result = '已设好';
        break;
      case 'unschedule': {
        const before = state.schedules.length;
        state.schedules = state.schedules.filter((s) => s.id !== action.scheduleId);
        if (state.schedules.length === before) throw new Error(`没有 id 为 ${action.scheduleId} 的定时任务`);
        action.result = '已取消';
        break;
      }
    }
    action.status = 'done';
  } catch (err) {
    action.status = 'failed';
    action.result = err instanceof Error ? err.message : String(err);
  }
}

/**
 * Check the watched rooms. Returns the notices to show (one per room that changed) and moves each
 * watch's `since` forward so the same thing is not reported twice.
 */
export function checkWatches(state: AssistantState, runs: WorkflowRun[], now = new Date()): string[] {
  const notices: string[] = [];
  for (const w of [...state.watches]) {
    const run = runs.find((r) => r.id === w.roomId);
    if (!run) {
      state.watches = state.watches.filter((x) => x !== w);
      notices.push(`「${w.roomTitle}」这个房间没了，我不再盯它。`);
      continue;
    }
    const since = Date.parse(w.since);
    const fresh = run.events.filter((e) => Date.parse(e.timestamp) > since);
    const parts: string[] = [];
    if (w.watchFor === 'error' || w.watchFor === 'any') {
      const failed = fresh.filter((e) => e.type === 'chat_failed' || e.type === 'node_failed' || e.type === 'run_failed');
      if (failed.length) parts.push(`出错了：${failed.slice(-2).map((e) => e.message).join('；')}`);
    }
    if (w.watchFor === 'approval' || w.watchFor === 'any') {
      const waiting = run.status === 'waiting_approval' || Object.values(run.nodes || {}).some((n) => n.status === 'waiting_approval');
      if (waiting && !w.approvalSeen) parts.push('在等你拍板');
      w.approvalSeen = waiting;
    }
    if (w.watchFor === 'done' || w.watchFor === 'any') {
      const busy = run.status === 'running' || run.messages.some((m) => m.status === 'streaming');
      const finished = fresh.filter((e) => e.type === 'chat_completed' || e.type === 'run_completed');
      if (!busy && finished.length) parts.push(`这一轮做完了（${finished.length} 条回复）`);
    }
    if (parts.length) {
      notices.push(`「${run.title}」${parts.join('；')}`);
      w.since = now.toISOString();
    }
  }
  return notices;
}

const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const localHHMM = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Schedules whose time has come today and that have not run today (catching up if the app was closed). */
export function dueSchedules(state: AssistantState, now = new Date()): AssistantSchedule[] {
  const today = localDate(now);
  const hhmm = localHHMM(now);
  return state.schedules.filter((s) => s.lastRunDate !== today && s.time <= hhmm);
}

export function markScheduleRan(schedule: AssistantSchedule, now = new Date()): void {
  schedule.lastRunDate = localDate(now);
}

/** What happened in the rooms since `sinceMs`, counted: for daily summaries. */
export function activityDigest(runs: WorkflowRun[], sinceMs: number): string {
  const lines: string[] = [];
  for (const run of [...runs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const msgs = run.messages.filter((m) => !m.retracted && Date.parse(m.createdAt) > sinceMs);
    if (!msgs.length) continue;
    const asks = msgs.filter((m) => m.role === 'user');
    const done = msgs.filter((m) => m.role === 'assistant' && m.status === 'done');
    const failed = msgs.filter((m) => m.role === 'assistant' && m.status === 'error');
    const files = new Set(msgs.flatMap((m) => (m.worktree?.status === 'collab' ? m.worktree.files : [])));
    const who = [...new Set(done.map((m) => m.senderName))];
    lines.push(
      `- 「${run.title}」：你发了 ${asks.length} 条，${who.length ? `${who.join('、')} 回了 ${done.length} 条` : '没有成员回复'}` +
        (failed.length ? `，${failed.length} 条出错` : '') +
        (files.size ? `，改了 ${files.size} 个文件（${[...files].slice(0, 5).join('、')}${files.size > 5 ? ' 等' : ''}）` : '') +
        (asks.length ? `。你最后问的是：${asks[asks.length - 1].content.replace(/\s+/g, ' ').slice(0, 80)}` : ''),
    );
  }
  return lines.length ? lines.join('\n') : '（这段时间所有房间都没有动静）';
}
