import { fakeProvider, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ChatMessage, WorkflowRun } from '../shared/types.js';
import {
  addMemory,
  assistantPrompt,
  assistantProvider,
  buildBriefing,
  chatWithAssistant,
  clearConversation,
  deleteMemory,
  loadAssistant,
  parseMemoryOps,
  roomsOverview,
  updateAssistantSettings,
} from '../server/assistant.js';
import { engine } from '../server/engine.js';
import { saveProviders } from '../server/store.js';

saveProviders([
  fakeProvider('big', 'ok', 'big'),
  fakeProvider('echo', 'echo'),
  fakeProvider('claude-haiku', 'ok', 'haiku'),
  fakeProvider('broken', 'e429'),
  fakeProvider('slowpoke', 'slow', '2'),
]);

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const msg = (over: Partial<ChatMessage>): ChatMessage =>
  ({ id: Math.random().toString(36).slice(2), role: 'assistant', senderId: 'm', senderName: 'M', accentColor: '', content: 'x', logs: [], status: 'done', createdAt: minutesAgo(1), ...over }) as ChatMessage;
const room = (over: Partial<WorkflowRun>): WorkflowRun =>
  ({ id: 'r1', title: '登录页', requirement: '', repoPath: 'D:/p', status: 'idle', createdAt: minutesAgo(60), updatedAt: minutesAgo(1), nodes: {}, messages: [], events: [], ...over }) as WorkflowRun;

describe('RINNE, the resident assistant', () => {
  test('talks through a light model unless the user picks one', () => {
    assert.equal(assistantProvider(loadAssistant())?.id, 'claude-haiku');
    assert.equal(assistantProvider(updateAssistantSettings({ providerId: 'big' }))?.id, 'big');
    // a member that no longer exists falls back to the default
    assert.equal(assistantProvider(updateAssistantSettings({ providerId: 'gone' }))?.id, 'claude-haiku');
    updateAssistantSettings({ providerId: null });
  });

  test('she sees every room, her memories and the recent conversation', async () => {
    const id = engine.createAndStartRun({ title: '支付重构', requirement: '', repoPath: tmpRoot, executionMode: 'real', startWorkflow: false }).id;
    await engine.sendChatMessage(id, { content: '@big 先看看支付模块', targetProviderIds: ['big'] });
    await waitForRun(() => engine.getRun(id), (r) => r.messages.some((m) => m.role === 'assistant' && m.status === 'done'));
    addMemory('用户喜欢简短的回答');
    updateAssistantSettings({ providerId: 'echo' });

    const state = await chatWithAssistant('现在都在干嘛？', engine.listRuns());
    const [u, a] = state.turns.slice(-2);
    assert.equal(u.content, '现在都在干嘛？');
    assert.equal(a.status, 'done');
    assert.match(a.content, /「支付重构」/);
    assert.match(a.content, /big（.*）：OK from big/);
    assert.match(a.content, /- 用户喜欢简短的回答/);
    assert.match(a.content, /【用户现在说】\s*现在都在干嘛？/);

    // the next prompt includes this exchange
    const next = assistantPrompt(state, [], '还有呢');
    assert.match(next, /用户：现在都在干嘛？/);
    updateAssistantSettings({ providerId: null });
  });

  test('memory lines in her reply are applied and hidden', () => {
    const parsed = parseMemoryOps('好的，以后都简短。\n【记住】回答要简短\n【忘掉】旧习惯');
    assert.equal(parsed.text, '好的，以后都简短。');
    assert.deepEqual(parsed.remember, ['回答要简短']);
    assert.deepEqual(parsed.forget, ['旧习惯']);
  });

  test('memories can be added and deleted by hand; clearing the chat keeps them', () => {
    const s = addMemory('  项目都在 D 盘  ');
    const m = s.memories.find((x) => x.text === '项目都在 D 盘')!;
    assert.ok(m, 'trimmed and stored');
    assert.equal(addMemory('项目都在 D 盘').memories.filter((x) => x.text === '项目都在 D 盘').length, 1, 'no duplicates');
    assert.equal(clearConversation().turns.length, 0);
    assert.ok(loadAssistant().memories.some((x) => x.id === m.id));
    assert.ok(!deleteMemory(m.id).memories.some((x) => x.id === m.id));
  });

  test('a failed model call shows as an error turn, and she can be asked again', async () => {
    updateAssistantSettings({ providerId: 'broken' });
    const state = await chatWithAssistant('在吗', []);
    const last = state.turns[state.turns.length - 1];
    assert.equal(last.status, 'error');
    assert.match(last.content, /没连上 broken/);
    updateAssistantSettings({ providerId: null });
    await assert.rejects(chatWithAssistant('   ', []), /说点什么/);
  });

  test('while she is thinking, reading her state does not mark the reply as cut off', async () => {
    updateAssistantSettings({ providerId: 'slowpoke' });
    const pending = chatWithAssistant('慢慢想', []);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(loadAssistant().turns.at(-1)?.status, 'thinking');
    addMemory('想的时候改设置也没关系');
    const done = await pending;
    assert.equal(done.turns.at(-1)?.status, 'done');
    assert.match(done.turns.at(-1)!.content, /slow but steady/);
    updateAssistantSettings({ providerId: null });
  });

  test('rooms waiting for the user are always in her view, however old', () => {
    const fresh = Array.from({ length: 9 }, (_, i) => room({ id: `f${i}`, title: `新房间${i}`, updatedAt: minutesAgo(i + 1) }));
    const gate = room({
      id: 'g',
      title: '构建脚本',
      status: 'running',
      updatedAt: minutesAgo(600),
      nodes: { approve: { status: 'waiting_approval' } } as unknown as WorkflowRun['nodes'],
    });
    const text = roomsOverview([...fresh, gate]);
    assert.match(text, /等用户拍板的：「构建脚本」/);
    assert.match(text, /## 「构建脚本」 room=g（等用户拍板/);
    assert.ok(!text.includes('新房间8'), 'only the 8 most recent of the rest');
    assert.match(roomsOverview(fresh), /目前没有等用户拍板的房间/);
  });

  test('the briefing lists what happened since the user left, room by room', () => {
    const since = minutesAgo(30);
    const runs = [
      room({
        id: 'a',
        title: '登录页',
        messages: [
          msg({ senderName: 'Sonnet', createdAt: minutesAgo(10) }),
          msg({ senderName: 'Codex', createdAt: minutesAgo(5) }),
          msg({ senderName: 'Codex', status: 'error', createdAt: minutesAgo(4) }),
          msg({ senderName: 'Old', createdAt: minutesAgo(90) }),
        ],
      }),
      room({ id: 'b', title: '支付', status: 'waiting_approval', updatedAt: minutesAgo(20) }),
      room({ id: 'c', title: '卡住的', status: 'running', messages: [msg({ senderName: 'Gemini', status: 'streaming', createdAt: minutesAgo(9) })] }),
      room({ id: 'd', title: '没动静', updatedAt: minutesAgo(200), messages: [msg({ createdAt: minutesAgo(200) })] }),
    ];
    const items = buildBriefing(runs, since);
    const of = (id: string) => items.filter((i) => i.roomId === id).map((i) => `${i.level}:${i.text}`);
    assert.deepEqual(of('a'), ['warn:1 条回复出错（Codex）', 'info:2 条新回复（Sonnet、Codex）']);
    assert.deepEqual(of('b'), ['action:在等你拍板']);
    assert.match(of('c')[0], /^warn:Gemini 已经 9 分钟没回完/);
    assert.deepEqual(of('d'), [], 'rooms with nothing new are left out');
    assert.deepEqual(buildBriefing(runs, 'not a time'), []);
  });
});
