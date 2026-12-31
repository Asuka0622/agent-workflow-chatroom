// RINNE (环音), the resident assistant: the mascot you can talk to in a small private window.
// She sees every room, remembers what you ask her to, and tells you what happened while you were away.
// She can also act (server/assistantActions.ts): the costly actions wait for the user's OK.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AssistantMemory,
  AssistantState,
  AssistantTurn,
  BriefingItem,
  ProviderConfig,
  TokenUsage,
  WorkflowRun,
} from '../shared/types.js';
import { isCodexSetupProvider } from '../shared/providerModels.js';
import { isApiProvider, runProviderApi } from './apiRunner.js';
import { autoRefreshBalance } from './balance.js';
import { runProviderCli } from './cliRunner.js';
import { runMockChatReply } from './mockRunner.js';
import {
  activityDigest,
  assistantMembers,
  checkWatches,
  dueSchedules,
  markScheduleRan,
  MAX_SCHEDULES,
  NEEDS_OK,
  parseActions,
  runAction,
} from './assistantActions.js';
import { dataDirPath, loadProviders, recordMemberUsage } from './store.js';
import { normalizeTokenUsage } from './tokenEstimator.js';

const MAX_TURNS = 60;
const MAX_MEMORIES = 80;

const stateFile = () => path.join(dataDirPath(), 'assistant.json');

/** the call RINNE is answering right now, if any */
let current: AbortController | null = null;

/** 'state' (AssistantState) whenever something changed that the user did not ask for; 'notice' (string) */
export const assistantEvents = new EventEmitter();

export function loadAssistant(): AssistantState {
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile(), 'utf8')) as Partial<AssistantState>;
    return {
      providerId: raw.providerId || undefined,
      briefing: raw.briefing !== false,
      memories: Array.isArray(raw.memories) ? raw.memories : [],
      watches: Array.isArray(raw.watches) ? raw.watches : [],
      schedules: Array.isArray(raw.schedules) ? raw.schedules : [],
      unread: Number(raw.unread) || 0,
      // a reply still "thinking" with no call in progress was cut off when the app closed: it will never finish
      turns: (Array.isArray(raw.turns) ? raw.turns : []).map((t) =>
        t.status === 'thinking' && !current ? { ...t, status: 'error' as const, content: t.content || '（应用关闭时还没回完）' } : t,
      ),
    };
  } catch {
    return { briefing: true, memories: [], turns: [], watches: [], schedules: [], unread: 0 };
  }
}

function saveAssistant(state: AssistantState): void {
  fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
  state.turns = state.turns.slice(-MAX_TURNS);
  state.memories = state.memories.slice(-MAX_MEMORIES);
  fs.writeFileSync(stateFile(), JSON.stringify(state, null, 2), 'utf8');
}

export function updateAssistantSettings(patch: { providerId?: string | null; briefing?: boolean }): AssistantState {
  const state = loadAssistant();
  if (patch.providerId !== undefined) state.providerId = patch.providerId || undefined;
  if (typeof patch.briefing === 'boolean') state.briefing = patch.briefing;
  saveAssistant(state);
  return state;
}

export function addMemory(text: string): AssistantState {
  const state = loadAssistant();
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (clean && !state.memories.some((m) => m.text === clean)) {
    state.memories.push({ id: crypto.randomUUID().slice(0, 8), text: clean, createdAt: new Date().toISOString() });
  }
  saveAssistant(state);
  return state;
}

export function deleteMemory(id: string): AssistantState {
  const state = loadAssistant();
  state.memories = state.memories.filter((m) => m.id !== id);
  saveAssistant(state);
  return state;
}

export function clearConversation(): AssistantState {
  const state = loadAssistant();
  state.turns = [];
  saveAssistant(state);
  return state;
}

/** The member RINNE talks through: the chosen one, else a light model, else the first usable member. */
export function assistantProvider(state: AssistantState, providers = loadProviders()): ProviderConfig | undefined {
  const usable = providers.filter((p) => !p.offline && !isCodexSetupProvider(p));
  const chosen = state.providerId ? usable.find((p) => p.id === state.providerId) : undefined;
  if (chosen) return chosen;
  return (
    usable.find((p) => /haiku/i.test(`${p.id} ${p.model || ''} ${p.name}`)) ||
    usable.find((p) => /flash|mini|lite/i.test(`${p.model || ''} ${p.name}`)) ||
    usable[0]
  );
}

const ago = (iso: string, now: number) => {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  return min < 1 ? '刚刚' : min < 60 ? `${min} 分钟前` : min < 1440 ? `${Math.round(min / 60)} 小时前` : `${Math.round(min / 1440)} 天前`;
};

/** What is going on in each room, newest first, for RINNE's prompt. */
export function roomsOverview(runs: WorkflowRun[], now = Date.now()): string {
  const byRecent = [...runs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  // the most recent rooms, plus any room that needs the user or still has someone working, however old
  const rooms = byRecent.filter((r, i) => i < 8 || waitsForUser(r) || r.messages.some((m) => m.status === 'streaming'));
  if (rooms.length === 0) return '（还没有任何房间）';
  const waiting = rooms.filter(waitsForUser).map((r) => `「${r.title}」`);
  const header = `共 ${runs.length} 个房间，下面是最近活跃的和需要用户处理的。${waiting.length ? `等用户拍板的：${waiting.join('、')}。` : '目前没有等用户拍板的房间。'}\n\n`;
  return header + rooms
    .map((run) => {
      const lines = [`## 「${run.title}」 room=${run.id}（${waitsForUser(run) ? '等用户拍板' : statusLabel(run)}，最后动静 ${ago(run.updatedAt, now)}，目录 ${run.repoPath}）`];
      const streaming = run.messages.filter((m) => m.role === 'assistant' && m.status === 'streaming');
      for (const m of streaming) lines.push(`- 进行中：${m.senderName} 已经回复了 ${ago(m.createdAt, now).replace('前', '')}${m.stageTitle ? `（${m.stageTitle}）` : ''}`);
      const recentErrors = run.messages.filter(
        (m) => m.role === 'assistant' && m.status === 'error' && !m.retracted && now - Date.parse(m.createdAt) < 6 * 3600_000,
      );
      for (const m of recentErrors.slice(-3)) lines.push(`- 出错：${m.senderName}（${ago(m.createdAt, now)}）：${oneLine(m.content, 120)}`);
      if (run.collab?.status === 'active' && run.collab.filesChanged > 0) {
        lines.push(`- 协作分支上有 ${run.collab.filesChanged} 个文件的改动还没应用到工作区`);
      }
      const talk = run.messages.filter((m) => m.role !== 'system' && m.status === 'done' && !m.retracted && m.content.trim()).slice(-4);
      if (talk.length) {
        lines.push('- 最近的发言：');
        for (const m of talk) lines.push(`  - ${m.role === 'user' ? '用户' : m.senderName}（${ago(m.createdAt, now)}）：${oneLine(m.content, 200)}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');
}

/** A room waiting for the user's decision: the whole run, or one gate while other branches keep going. */
export function waitsForUser(run: WorkflowRun): boolean {
  return run.status === 'waiting_approval' || Object.values(run.nodes || {}).some((n) => n.status === 'waiting_approval');
}

function statusLabel(run: WorkflowRun): string {
  return (
    {
      idle: '空闲',
      running: '有成员在干活',
      waiting_approval: '等用户拍板',
      completed: '已完成',
      failed: '失败',
      aborted: '已停止',
    } as const
  )[run.status];
}

const oneLine = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/**
 * What happened while the user was away: worked out from the rooms' own records, no model involved.
 * Rooms with nothing new are left out.
 */
export function buildBriefing(runs: WorkflowRun[], since: string, now = Date.now()): BriefingItem[] {
  const sinceMs = Date.parse(since);
  if (!Number.isFinite(sinceMs)) return [];
  const items: BriefingItem[] = [];
  for (const run of [...runs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const fresh = (iso: string) => Date.parse(iso) > sinceMs;
    const add = (level: BriefingItem['level'], text: string) => items.push({ roomId: run.id, roomTitle: run.title, level, text });
    const replies = run.messages.filter((m) => m.role === 'assistant' && !m.retracted && fresh(m.createdAt));
    const done = replies.filter((m) => m.status === 'done');
    const failed = replies.filter((m) => m.status === 'error');
    if (waitsForUser(run)) add('action', '在等你拍板');
    const stuck = run.messages.filter((m) => m.role === 'assistant' && m.status === 'streaming' && now - Date.parse(m.createdAt) > 5 * 60_000);
    for (const m of stuck) add('warn', `${m.senderName} 已经 ${Math.round((now - Date.parse(m.createdAt)) / 60000)} 分钟没回完，可能卡住了`);
    if (failed.length) add('warn', `${failed.length} 条回复出错（${[...new Set(failed.map((m) => m.senderName))].join('、')}）`);
    if (done.length) add('info', `${done.length} 条新回复（${[...new Set(done.map((m) => m.senderName))].join('、')}）`);
    if (run.collab?.status === 'active' && run.collab.filesChanged > 0 && done.some((m) => m.worktree?.status === 'collab')) {
      add('action', `成员改了文件，协作分支上有 ${run.collab.filesChanged} 个文件等你确认应用`);
    }
  }
  return items;
}

/** Lines RINNE writes to change her memory; taken out of what the user sees. */
export function parseMemoryOps(reply: string): { text: string; remember: string[]; forget: string[] } {
  const remember: string[] = [];
  const forget: string[] = [];
  const kept: string[] = [];
  for (const line of reply.split('\n')) {
    const r = line.match(/^\s*【记住】\s*(.+)$/);
    const f = line.match(/^\s*【忘掉】\s*(.+)$/);
    if (r) remember.push(r[1].trim());
    else if (f) forget.push(f[1].trim());
    else kept.push(line);
  }
  return { text: kept.join('\n').trim(), remember, forget };
}

export function assistantPrompt(
  state: AssistantState,
  runs: WorkflowRun[],
  userText: string,
  now = new Date(),
  ctx: { activeRoomId?: string } = {},
): string {
  const memories = state.memories.length ? state.memories.map((m) => `- ${m.text}`).join('\n') : '（还没有）';
  const history = state.turns
    .filter((t) => t.status === 'done')
    .slice(-12)
    .map((t) => `${t.role === 'user' ? '用户' : '环音'}：${t.content.slice(0, 800)}`)
    .join('\n\n');
  return `你是「环音」(RINNE)，这个本地多模型协作聊天室的常驻助理，也是它的看板娘。用户是这里的主人。
说话像一个靠谱又亲切的搭档：简短、直接、口语化，用中文，不要客套，不要长篇大论。
你能看到下面所有房间的情况；用户问起时，根据这些情况回答，说清楚是哪个房间、哪个成员。
问到"有什么等我处理的"时，先看"等用户拍板的"房间，再看出错和卡住的回复。
不知道的就说不知道，不要编。

【你记得的事】
${memories}

【现在时间】${now.toLocaleString('zh-CN', { hour12: false })}

【各房间现在的情况】
${roomsOverview(runs, now.getTime())}

【用户现在打开的房间】${activeRoomLine(runs, ctx.activeRoomId)}

【群里的成员】（发消息时 members 只能用这里的 id）
${assistantMembers().map((m) => `- ${m.id}：${m.name}（${m.kind}）`).join('\n') || '（没有可用的成员）'}

【你正在盯的房间】
${state.watches.map((w) => `- 「${w.roomTitle}」 room=${w.roomId}，${w.watchFor}`).join('\n') || '（没有）'}

【定时任务】（最多 ${MAX_SCHEDULES} 个）
${state.schedules.map((x) => `- id=${x.id} 每天 ${x.time}：${x.task}`).join('\n') || '（没有）'}

【你和用户最近的对话】
${history || '（这是你们第一次聊）'}

【用户现在说】
${userText}

如果用户告诉你需要长期记住的偏好、习惯或约定（比如"以后……""记住……""我喜欢……"），在回复最后单独一行写：【记住】一句话写清这件事
如果用户要你忘掉某件事，单独一行写：【忘掉】那件事里的关键词
这两种行用户看不到，只会显示"已记住 / 已忘掉"。

【你能替用户做的事】用户明确要你做时，在回复最后每个动作单独一行写：【动作】{JSON}
- 发消息给成员：{"type":"send","room":"房间 room 或 new","title":"新房间名（room 为 new 时写）","members":["成员 id"],"content":"发到群里的话，以用户的名义发，写清楚要成员做什么","editMode":是否允许改文件 true/false,"relay":成员之间互相 @ 接力的轮数 0-10}
- 打开房间给用户看：{"type":"open","room":"房间 room"}
- 盯着房间，有情况叫用户：{"type":"watch","room":"房间 room","for":"error|done|approval|any"}
- 不盯了：{"type":"unwatch","room":"房间 room"}
- 每天定时做一件事：{"type":"schedule","time":"HH:MM","task":"到点要你做什么，比如总结过去 24 小时各房间的进度"}
- 取消定时任务：{"type":"unschedule","id":"定时任务 id"}
- 停下房间里正在进行的回复：{"type":"stop","room":"房间 room"}
规则：
- 用户只是问问题，就只回答，不要加动作。
- 发消息、停下、定时会先给用户看一张确认卡片，用户点了才执行；打开、盯房间、取消会直接执行。所以正文里说"我准备……，你确认一下"，不要说"已经发了"。
- 用户要改代码、改文件时 editMode 写 true；只是讨论、出方案写 false。
- 用户说"这个房间"指上面"用户现在打开的房间"。没说房间又不是新任务时，问一句再做。
- room 和 members 只能用上面列出来的值，不要编。`;
}

function activeRoomLine(runs: WorkflowRun[], id?: string): string {
  const run = runs.find((r) => r.id === id);
  return run ? `「${run.title}」 room=${run.id}` : '（没有打开房间）';
}

/** Ask the member she talks through; a member set to rehearsal answers with a canned reply. */
async function askModel(provider: ProviderConfig, prompt: string, signal: AbortSignal, userText: string) {
  const res: { output: string; usage?: TokenUsage } = provider.forceMock
    ? {
        output: await runMockChatReply({
          providerName: provider.shortName,
          userMessage: userText,
          recentHistory: '',
          repoPath: dataDirPath(),
          onLog: () => undefined,
          signal,
        }),
      }
    : isApiProvider(provider)
      ? await runProviderApi(provider, prompt, { signal })
      : await runProviderCli(provider, prompt, { cwd: dataDirPath(), signal, mcp: false });
  if (!provider.forceMock) {
    recordMemberUsage(provider.id, res.usage || normalizeTokenUsage(undefined, { inputText: prompt, outputText: res.output || '' }, 'estimated'));
    autoRefreshBalance(provider.id);
  }
  return res;
}

/** Send the user's words to RINNE; resolves with the state once she has answered (or failed). */
export async function chatWithAssistant(
  userText: string,
  runs: WorkflowRun[],
  onChange?: (state: AssistantState) => void,
  ctx: { activeRoomId?: string } = {},
): Promise<AssistantState> {
  const text = userText.trim();
  if (!text) throw new Error('说点什么吧');
  if (current) throw new Error('环音还在回上一句，等她说完，或者先停下');
  let state = loadAssistant();
  const provider = assistantProvider(state);
  if (!provider) throw new Error('还没有可用的成员，先在「成员」里添加一个模型，再回来找环音');
  const prompt = assistantPrompt(state, runs, text, new Date(), ctx);
  const at = new Date().toISOString();
  const userTurn: AssistantTurn = { id: crypto.randomUUID().slice(0, 8), role: 'user', content: text, at, status: 'done' };
  const reply: AssistantTurn = { id: crypto.randomUUID().slice(0, 8), role: 'assistant', content: '', at, status: 'thinking' };
  state.turns.push(userTurn, reply);
  saveAssistant(state);
  onChange?.(state);

  const aborter = new AbortController();
  current = aborter;
  try {
    const res = await askModel(provider, prompt, aborter.signal, text);
    const memOps = parseMemoryOps(res.output || '');
    const { remember, forget } = memOps;
    const { text: shown, actions } = parseActions(memOps.text, runs);
    state = loadAssistant();
    // the free, reversible ones run now; send / stop / schedule wait for the user
    for (const a of actions) {
      if (a.status === 'proposed' && !NEEDS_OK.includes(a.type)) await runAction(a, state, runs, ctx);
    }
    const forgotten: string[] = [];
    for (const key of forget) {
      const hit = state.memories.filter((m) => m.text.includes(key));
      forgotten.push(...hit.map((m) => m.text));
      state.memories = state.memories.filter((m) => !hit.includes(m));
    }
    for (const r of remember) {
      const clean = r.replace(/\s+/g, ' ').trim().slice(0, 300);
      if (clean && !state.memories.some((m) => m.text === clean)) {
        state.memories.push({ id: crypto.randomUUID().slice(0, 8), text: clean, createdAt: new Date().toISOString() });
      }
    }
    patchTurn(state, reply.id, {
      content: shown || (remember.length ? '好，记下了。' : actions.length ? '好。' : '……'),
      status: 'done',
      actions: actions.length ? actions : undefined,
      remembered: remember.length ? remember : undefined,
      forgotten: forgotten.length ? forgotten : undefined,
    });
  } catch (err) {
    state = loadAssistant();
    patchTurn(state, reply.id, {
      status: 'error',
      content: aborter.signal.aborted ? '（已停下）' : `没连上 ${provider.shortName}：${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    current = null;
  }
  saveAssistant(state);
  onChange?.(state);
  return state;
}

function patchTurn(state: AssistantState, id: string, patch: Partial<AssistantTurn>): void {
  const turn = state.turns.find((t) => t.id === id);
  if (turn) Object.assign(turn, patch);
}

export function stopAssistant(): boolean {
  if (!current) return false;
  current.abort();
  return true;
}

export type { AssistantMemory };

/** The user's OK (or no) on an action she proposed. */
export async function decideAction(
  turnId: string,
  index: number,
  decision: 'run' | 'cancel',
  runs: WorkflowRun[],
  ctx: { activeRoomId?: string } = {},
): Promise<{ state: AssistantState; openRoomId?: string }> {
  const state = loadAssistant();
  const action = state.turns.find((t) => t.id === turnId)?.actions?.[index];
  if (!action) throw new Error('找不到这个动作');
  if (action.status !== 'proposed') throw new Error('这个动作已经处理过了');
  if (decision === 'cancel') {
    action.status = 'cancelled';
    action.result = '没执行';
  } else {
    await runAction(action, state, runs, ctx);
  }
  saveAssistant(state);
  return { state, openRoomId: String(action.status) === 'done' ? action.openRoomId : undefined };
}

export function markAssistantRead(): AssistantState {
  const state = loadAssistant();
  if (state.unread) {
    state.unread = 0;
    saveAssistant(state);
  }
  return state;
}

export function removeWatch(id: string): AssistantState {
  const state = loadAssistant();
  state.watches = state.watches.filter((w) => w.id !== id);
  saveAssistant(state);
  return state;
}

export function removeSchedule(id: string): AssistantState {
  const state = loadAssistant();
  state.schedules = state.schedules.filter((x) => x.id !== id);
  saveAssistant(state);
  return state;
}

function pushNotice(state: AssistantState, content: string, kind: AssistantTurn['kind'], status: AssistantTurn['status'] = 'done'): AssistantTurn {
  const turn: AssistantTurn = { id: crypto.randomUUID().slice(0, 8), role: 'assistant', content, at: new Date().toISOString(), status, kind };
  state.turns.push(turn);
  state.unread += 1;
  return turn;
}

/**
 * One pass of the background loop: report watched rooms that changed (free) and run the daily tasks
 * that are due (one model call each). Returns once due tasks have finished.
 */
export async function tickAssistant(source: WorkflowRun[] | AssistantRoomReader, now = new Date()): Promise<void> {
  let state = loadAssistant();
  const due = current ? [] : dueSchedules(state, now);
  if (!state.watches.length && !due.length) return;
  // A daily digest needs all rooms; a watch only needs the rooms it names.
  // Do not parse archived transcripts every five seconds while the assistant is idle.
  const runs = typeof source !== 'function' ? source : source(
    due.length ? undefined : new Set(state.watches.map(watch => watch.roomId)),
  );
  // A watch may clear its approval marker without a notice. Persist real watch
  // changes, but do not rewrite the entire conversation for an unchanged poll.
  const previousWatches = state.watches.length ? JSON.stringify(state.watches) : undefined;
  const notices = checkWatches(state, runs, now);
  for (const n of notices) {
    pushNotice(state, n, 'notice');
    assistantEvents.emit('notice', n);
  }
  for (const d of due) markScheduleRan(d, now);
  if (notices.length || due.length || (previousWatches !== undefined && previousWatches !== JSON.stringify(state.watches))) {
    saveAssistant(state);
  }
  if (notices.length) assistantEvents.emit('state', state);

  for (const task of due) {
    const provider = assistantProvider(state);
    if (!provider) break;
    state = loadAssistant();
    const turn = pushNotice(state, '', 'scheduled', 'thinking');
    saveAssistant(state);
    assistantEvents.emit('state', state);
    const userText = `【定时任务：每天 ${task.time}】${task.task}\n\n【过去 24 小时各房间的动静】\n${activityDigest(runs, now.getTime() - 24 * 3600_000)}`;
    const aborter = new AbortController();
    current = aborter;
    let content: string;
    let status: AssistantTurn['status'] = 'done';
    try {
      const prompt = assistantPrompt(state, runs, userText, now);
      const res = await askModel(provider, prompt, aborter.signal, userText);
      // a scheduled run only reports: actions it suggests are left for the user to ask for
      content = parseActions(parseMemoryOps(res.output || '').text, runs).text || '（她没说什么）';
    } catch (err) {
      status = 'error';
      content = `定时任务没做成（${provider.shortName}）：${err instanceof Error ? err.message : String(err)}`;
    } finally {
      current = null;
    }
    state = loadAssistant();
    patchTurn(state, turn.id, { content: `**每天 ${task.time} · ${task.task}**\n\n${content}`, status });
    saveAssistant(state);
    assistantEvents.emit('state', state);
    assistantEvents.emit('notice', `定时任务「${task.task.slice(0, 20)}」做好了`);
  }
}

type AssistantRoomReader = (onlyIds?: ReadonlySet<string>) => WorkflowRun[];

let loop: NodeJS.Timeout | null = null;
let ticking = false;

/** Start checking watched rooms and daily tasks every few seconds (server start). */
export function startAssistantLoop(getRuns: AssistantRoomReader, everyMs = 5000): void {
  if (loop) return;
  loop = setInterval(() => {
    if (ticking) return;
    ticking = true;
    void tickAssistant(getRuns)
      .catch(() => undefined)
      .finally(() => {
        ticking = false;
      });
  }, everyMs);
  loop.unref?.();
}
