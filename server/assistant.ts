// RINNE (环音), the resident assistant: the mascot you can talk to in a small private window.
// She sees every room, remembers what you ask her to, and tells you what happened while you were away.
// For now she only looks and talks: she does not send messages, open rooms or edit files.
import crypto from 'node:crypto';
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
import { dataDirPath, loadProviders, recordMemberUsage } from './store.js';
import { normalizeTokenUsage } from './tokenEstimator.js';

const MAX_TURNS = 60;
const MAX_MEMORIES = 80;

const stateFile = () => path.join(dataDirPath(), 'assistant.json');

/** the call RINNE is answering right now, if any */
let current: AbortController | null = null;

export function loadAssistant(): AssistantState {
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile(), 'utf8')) as Partial<AssistantState>;
    return {
      providerId: raw.providerId || undefined,
      briefing: raw.briefing !== false,
      memories: Array.isArray(raw.memories) ? raw.memories : [],
      // a reply still "thinking" with no call in progress was cut off when the app closed: it will never finish
      turns: (Array.isArray(raw.turns) ? raw.turns : []).map((t) =>
        t.status === 'thinking' && !current ? { ...t, status: 'error' as const, content: t.content || '（应用关闭时还没回完）' } : t,
      ),
    };
  } catch {
    return { briefing: true, memories: [], turns: [] };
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
      const lines = [`## 「${run.title}」（${waitsForUser(run) ? '等用户拍板' : statusLabel(run)}，最后动静 ${ago(run.updatedAt, now)}，目录 ${run.repoPath}）`];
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

export function assistantPrompt(state: AssistantState, runs: WorkflowRun[], userText: string, now = new Date()): string {
  const memories = state.memories.length ? state.memories.map((m) => `- ${m.text}`).join('\n') : '（还没有）';
  const history = state.turns
    .filter((t) => t.status === 'done')
    .slice(-12)
    .map((t) => `${t.role === 'user' ? '用户' : '环音'}：${t.content.slice(0, 800)}`)
    .join('\n\n');
  return `你是「环音」(RINNE)，这个本地多模型协作聊天室的常驻助理，也是它的看板娘。用户是这里的主人。
说话像一个靠谱又亲切的搭档：简短、直接、口语化，用中文，不要客套，不要长篇大论。
你能看到下面所有房间的情况；用户问起时，根据这些情况回答，说清楚是哪个房间、哪个成员。
你现在还不能替用户操作（发消息、开房间、改文件）。只有用户要你做这些时，才说你还做不到，并告诉用户在界面哪里点；用户没提就别说。
问到"有什么等我处理的"时，先看"等用户拍板的"房间，再看出错和卡住的回复。
不知道的就说不知道，不要编。

【你记得的事】
${memories}

【现在时间】${now.toLocaleString('zh-CN', { hour12: false })}

【各房间现在的情况】
${roomsOverview(runs, now.getTime())}

【你和用户最近的对话】
${history || '（这是你们第一次聊）'}

【用户现在说】
${userText}

如果用户告诉你需要长期记住的偏好、习惯或约定（比如"以后……""记住……""我喜欢……"），在回复最后单独一行写：【记住】一句话写清这件事
如果用户要你忘掉某件事，单独一行写：【忘掉】那件事里的关键词
这两种行用户看不到，只会显示"已记住 / 已忘掉"。`;
}

/** Send the user's words to RINNE; resolves with the state once she has answered (or failed). */
export async function chatWithAssistant(
  userText: string,
  runs: WorkflowRun[],
  onChange?: (state: AssistantState) => void,
): Promise<AssistantState> {
  const text = userText.trim();
  if (!text) throw new Error('说点什么吧');
  if (current) throw new Error('环音还在回上一句，等她说完，或者先停下');
  let state = loadAssistant();
  const provider = assistantProvider(state);
  if (!provider) throw new Error('还没有可用的成员，先在「成员」里添加一个模型，再回来找环音');
  const prompt = assistantPrompt(state, runs, text);
  const at = new Date().toISOString();
  const userTurn: AssistantTurn = { id: crypto.randomUUID().slice(0, 8), role: 'user', content: text, at, status: 'done' };
  const reply: AssistantTurn = { id: crypto.randomUUID().slice(0, 8), role: 'assistant', content: '', at, status: 'thinking' };
  state.turns.push(userTurn, reply);
  saveAssistant(state);
  onChange?.(state);

  const aborter = new AbortController();
  current = aborter;
  try {
    // a member set to rehearsal answers with a canned reply, as it does in the rooms
    const res: { output: string; usage?: TokenUsage } = provider.forceMock
      ? {
          output: await runMockChatReply({
            providerName: provider.shortName,
            userMessage: text,
            recentHistory: '',
            repoPath: dataDirPath(),
            onLog: () => undefined,
            signal: aborter.signal,
          }),
        }
      : isApiProvider(provider)
        ? await runProviderApi(provider, prompt, { signal: aborter.signal })
        : await runProviderCli(provider, prompt, { cwd: dataDirPath(), signal: aborter.signal, mcp: false });
    const { text: shown, remember, forget } = parseMemoryOps(res.output || '');
    state = loadAssistant();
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
      content: shown || (remember.length ? '好，记下了。' : '……'),
      status: 'done',
      remembered: remember.length ? remember : undefined,
      forgotten: forgotten.length ? forgotten : undefined,
    });
    if (!provider.forceMock) recordMemberUsage(
      provider.id,
      res.usage || normalizeTokenUsage(undefined, { inputText: prompt, outputText: res.output || '' }, 'estimated'),
    );
    autoRefreshBalance(provider.id);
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
