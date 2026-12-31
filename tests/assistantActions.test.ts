import { fakeProvider, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { AssistantState, RunEvent, WorkflowRun } from '../shared/types.js';
import { chatWithAssistant, decideAction, loadAssistant, tickAssistant, updateAssistantSettings } from '../server/assistant.js';
import { activityDigest, checkWatches, dueSchedules, markScheduleRan, parseActions, runAction } from '../server/assistantActions.js';
import { engine } from '../server/engine.js';
import { saveProviders } from '../server/store.js';

const replyFile = path.join(tmpRoot, 'rinne-reply.txt');
saveProviders([
  fakeProvider('rinne', 'say-file', replyFile),
  fakeProvider('echo', 'echo'),
  fakeProvider('sonnet', 'ok', 'sonnet'),
  fakeProvider('gpt', 'ok', 'gpt'),
]);
updateAssistantSettings({ providerId: 'rinne' });
const sheSays = (text: string) => fs.writeFileSync(replyFile, text, 'utf8');

const newRoom = (title: string) =>
  engine.createAndStartRun({ title, requirement: '', repoPath: tmpRoot, executionMode: 'real', startWorkflow: false });
const lastTurn = (s: AssistantState) => s.turns[s.turns.length - 1];
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const ev = (type: RunEvent['type'], message: string, at = ago(0)): RunEvent => ({ id: Math.random().toString(36).slice(2), timestamp: at, type, message });
const fakeRun = (over: Partial<WorkflowRun>) =>
  ({ id: 'w1', title: '登录页', requirement: '', repoPath: 'D:/p', status: 'idle', createdAt: ago(60), updatedAt: ago(1), nodes: {}, messages: [], events: [], ...over }) as WorkflowRun;

describe('RINNE acting for the user', () => {
  test('her action lines are checked: unknown rooms, members and bad times are refused with a reason', () => {
    const room = newRoom('解析');
    const runs = engine.listRuns();
    const { text, actions } = parseActions(
      [
        '我准备让 sonnet 去改。',
        `【动作】{"type":"send","room":"${room.id}","members":["sonnet"],"content":"把登录页改了","editMode":true,"relay":2}`,
        '【动作】{"type":"send","room":"new","title":"新功能","members":["nobody"],"content":"x"}',
        '【动作】{"type":"watch","room":"no-such-room","for":"error"}',
        '【动作】{"type":"schedule","time":"9点","task":"总结"}',
        '【动作】{不是 JSON}',
      ].join('\n'),
      runs,
    );
    assert.equal(text, '我准备让 sonnet 去改。', 'action lines are hidden from the reply');
    assert.equal(actions[0].status, 'proposed');
    assert.match(actions[0].summary, /在「解析」发给 sonnet（改文件模式），允许互聊 2 轮/);
    assert.deepEqual(actions.slice(1).map((a) => [a.status, a.result]), [
      ['failed', '没有这些成员：nobody'],
      ['failed', '找不到房间 no-such-room'],
      ['failed', '时间要写成 时:分，比如 09:00（她写的是 9点）'],
      ['failed', '她写的动作格式不对，没执行'],
    ]);
  });

  test('sending waits for the OK, then goes out to the members in a new room', async () => {
    const base = newRoom('当前房间');
    sheSays('我准备开个新房间让 sonnet 和 gpt 一起看，你确认一下。\n【动作】{"type":"send","room":"new","title":"登录页改版","members":["sonnet","gpt"],"content":"一起看看登录页怎么改"}');
    let state = await chatWithAssistant('让 sonnet 和 gpt 一起看看登录页', engine.listRuns(), undefined, { activeRoomId: base.id });
    const turn = lastTurn(state);
    assert.equal(turn.actions?.[0].status, 'proposed');
    assert.ok(!engine.listRuns().some((r) => r.title === '登录页改版'), 'nothing happens before the OK');

    const { state: after, openRoomId } = await decideAction(turn.id, 0, 'run', engine.listRuns(), { activeRoomId: base.id });
    state = after;
    assert.equal(lastTurn(state).actions?.[0].status, 'done');
    const room = engine.getRun(openRoomId!)!;
    assert.equal(room.title, '登录页改版');
    assert.equal(room.repoPath, base.repoPath, 'a new room works in the folder of the room the user had open');
    const run = await waitForRun(() => engine.getRun(room.id), (r) => r.messages.filter((m) => m.role === 'assistant' && m.status === 'done').length >= 2);
    assert.equal(run.messages.find((m) => m.role === 'user')?.content, '一起看看登录页怎么改');
    await assert.rejects(decideAction(turn.id, 0, 'run', engine.listRuns()), /已经处理过了/);
  });

  test('a declined action does nothing', async () => {
    const room = newRoom('别停');
    sheSays(`要停下吗？\n【动作】{"type":"stop","room":"${room.id}"}`);
    const state = await chatWithAssistant('停下别停这个房间', engine.listRuns());
    const { state: after } = await decideAction(lastTurn(state).id, 0, 'cancel', engine.listRuns());
    assert.equal(lastTurn(after).actions?.[0].status, 'cancelled');
  });

  test('opening and watching a room happen at once, no OK needed', async () => {
    const room = newRoom('盯这个');
    sheSays(`好，我盯着。\n【动作】{"type":"watch","room":"${room.id}","for":"error"}\n【动作】{"type":"open","room":"${room.id}"}`);
    const state = await chatWithAssistant('盯着这个房间，出错了叫我', engine.listRuns(), undefined, { activeRoomId: room.id });
    assert.deepEqual(lastTurn(state).actions?.map((a) => a.status), ['done', 'done']);
    assert.equal(lastTurn(state).actions?.[1].openRoomId, room.id);
    const w = loadAssistant().watches.find((x) => x.roomId === room.id);
    assert.equal(w?.watchFor, 'error');
  });

  test('watched rooms: errors, approvals and finished turns are reported once', () => {
    const state = loadAssistant();
    state.watches = [
      { id: 'a', roomId: 'w1', roomTitle: '登录页', watchFor: 'any', since: ago(10), createdAt: ago(10) },
      { id: 'b', roomId: 'gone', roomTitle: '旧房间', watchFor: 'error', since: ago(10), createdAt: ago(10) },
    ];
    const runs = [
      fakeRun({
        status: 'waiting_approval',
        events: [ev('chat_failed', '「Codex」回复失败（429 限流）'), ev('chat_completed', '「Sonnet」已回复', ago(20))],
      }),
    ];
    const first = checkWatches(state, runs);
    assert.deepEqual(first, ['「登录页」出错了：「Codex」回复失败（429 限流）；在等你拍板', '「旧房间」这个房间没了，我不再盯它。']);
    assert.equal(state.watches.length, 1);
    assert.deepEqual(checkWatches(state, runs, new Date(Date.now() + 1000)), [], 'nothing new, nothing said');
    runs[0].status = 'idle';
    runs[0].events.push(ev('chat_completed', '「Sonnet」已回复', new Date(Date.now() + 2000).toISOString()));
    assert.deepEqual(checkWatches(state, runs, new Date(Date.now() + 3000)), ['「登录页」这一轮做完了（1 条回复）']);
  });

  test('a daily task set after its time has passed starts tomorrow, not right away', async () => {
    const state = loadAssistant();
    state.schedules = [];
    const action = { type: 'schedule' as const, time: '00:00', task: '总结', status: 'proposed' as const, summary: '' };
    await runAction(action, state, []);
    assert.equal(action.status, 'done');
    assert.equal(dueSchedules(state).length, 0);
    assert.equal(dueSchedules(state, new Date(Date.now() + 24 * 3600_000)).length, 1);
  });

  test('daily tasks run once a day, catching up if the app was closed at the time', () => {
    const state = loadAssistant();
    state.schedules = [{ id: 's1', time: '09:00', task: '总结', createdAt: ago(1000) }];
    const at = (h: number, m: number, day = 2) => new Date(2026, 11, day, h, m);
    assert.equal(dueSchedules(state, at(8, 59)).length, 0);
    assert.equal(dueSchedules(state, at(10, 30)).length, 1, 'opened late: runs now');
    markScheduleRan(state.schedules[0], at(10, 30));
    assert.equal(dueSchedules(state, at(23, 0)).length, 0, 'once a day');
    assert.equal(dueSchedules(state, at(9, 0, 3)).length, 1, 'again the next day');
  });

  test('a due daily task is answered with the last 24 hours in view, and counts as unread', async () => {
    const room = newRoom('昨天的活');
    await engine.sendChatMessage(room.id, { content: '@sonnet 看下首页', targetProviderIds: ['sonnet'] });
    await waitForRun(() => engine.getRun(room.id), (r) => r.messages.some((m) => m.role === 'assistant' && m.status === 'done'));
    updateAssistantSettings({ providerId: 'echo' });
    const s = loadAssistant();
    s.watches = [];
    s.unread = 0;
    s.schedules = [{ id: 's2', time: '00:00', task: '总结过去 24 小时的进度', createdAt: ago(10) }];
    fs.writeFileSync(path.join(process.env.AGENT_WORKFLOW_DATA_DIR!, 'assistant.json'), JSON.stringify(s));

    let reads = 0;
    const lazyRooms = (ids?: ReadonlySet<string>) => {
      assert.equal(ids, undefined, 'a due digest still reads all rooms');
      reads++;
      return engine.listRuns(ids);
    };
    await tickAssistant(lazyRooms);
    assert.equal(reads, 1);
    const after = loadAssistant();
    const t = lastTurn(after);
    assert.equal(t.kind, 'scheduled');
    assert.equal(t.status, 'done');
    assert.match(t.content, /每天 00:00 · 总结过去 24 小时的进度/);
    assert.match(t.content, /「昨天的活」：你发了 1 条，sonnet 回了 1 条/);
    assert.equal(after.unread, 1);
    await tickAssistant(lazyRooms);
    assert.equal(reads, 1, 'a schedule which already ran must not reload the rooms');
    assert.equal(loadAssistant().turns.length, after.turns.length, 'not twice in one day');
    updateAssistantSettings({ providerId: 'rinne' });
  });

  test('the digest leaves quiet rooms out', () => {
    assert.equal(activityDigest([fakeRun({ messages: [] })], Date.now() - 3600_000), '（这段时间所有房间都没有动静）');
  });
});
