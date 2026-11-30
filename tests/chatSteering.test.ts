import { fakeProvider, makeRepo, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { WorkflowRun } from '../shared/types.js';
import { engine } from '../server/engine.js';
import { saveProviders } from '../server/store.js';

saveProviders([
  fakeProvider('m1', 'append', 'one'),
  fakeProvider('s1', 'append-slow', 'one'),
  fakeProvider('m2', 'append', 'two'),
  fakeProvider('echo', 'echo'),
  fakeProvider('slow', 'slow', '20'),
  fakeProvider('ok', 'ok', 'quick'),
]);

const read = (p: string) => fs.readFileSync(p, 'utf8').replace(/\r/g, '');
const room = (repo = tmpRoot) => engine.createAndStartRun({ title: 't', requirement: '', repoPath: repo, executionMode: 'real', startWorkflow: false }).id;
const replies = (r: WorkflowRun) => r.messages.filter((m) => m.role === 'assistant');
const settled = (n: number) => (r: WorkflowRun) => replies(r).filter((m) => m.status !== 'streaming').length >= n;

describe('steering the conversation', () => {
  test('members asked together in edit mode take turns: the second builds on the first', async () => {
    const id = room(makeRepo('steer-queue'));
    // s1 takes a while, so m2 is asked while s1 is still editing
    await engine.sendChatMessage(id, { content: '@s1 @m2 各加一行', targetProviderIds: ['s1', 'm2'], editMode: true });
    const run = await waitForRun(() => engine.getRun(id), settled(2), 30_000);
    // whichever got there first edits; the other waits and continues from its result
    const waited = replies(run).filter((m) => m.logs.some((l) => l.includes('等它改完')));
    assert.equal(waited.length, 1, 'exactly one of them waited its turn');
    const second = waited[0];
    const first = replies(run).find((m) => m.id !== second.id)!;
    assert.deepEqual([first.worktree?.status, second.worktree?.status], ['collab', 'collab'], 'no clash');
    assert.notEqual(second.worktree?.baseCommit, first.worktree?.baseCommit, 'the second started from the first one’s result');
    const lineOf = (m: typeof first) => (m.senderId === 's1' ? 'one' : 'two');
    assert.equal(read(path.join(run.collab!.viewPath, 'notes.txt')), `${lineOf(first)}\n${lineOf(second)}\n`, 'appended after the first one’s line');
    // the session log shows who waited and when each started editing
    const queued = run.events.filter((e) => e.type === 'chat_edit_queued');
    assert.equal(queued.length, 1);
    assert.equal(queued[0].messageId, second.id);
    assert.equal(run.events.filter((e) => e.type === 'chat_edit_started').length, 2);
  });

  test('a member is told what others changed since it last spoke', async () => {
    const id = room(makeRepo('steer-aware'));
    await engine.sendChatMessage(id, { content: '@m1 加一行', targetProviderIds: ['m1'], editMode: true });
    await waitForRun(() => engine.getRun(id), settled(1));
    await engine.sendChatMessage(id, { content: '@echo 看看现在的情况', targetProviderIds: ['echo'] });
    const run = await waitForRun(() => engine.getRun(id), settled(2));
    const echo = replies(run)[1];
    assert.match(echo.content, /其他成员改过的代码/);
    assert.match(echo.content, /m1 改了 notes\.txt/);
    assert.match(echo.content, /\+one/, 'with the diff itself');
  });

  test('interrupt and redirect: the running reply stops, the new instruction goes ahead', async () => {
    const id = room();
    await engine.sendChatMessage(id, { content: '@slow 慢慢做', targetProviderIds: ['slow'] });
    await waitForRun(() => engine.getRun(id), (r) => replies(r).some((m) => m.logs.length > 0));
    await engine.sendChatMessage(id, { content: '@ok 换个方向', targetProviderIds: ['ok'], interrupt: true });
    const run = await waitForRun(() => engine.getRun(id), settled(2));
    const [slow, ok] = replies(run);
    assert.equal(slow.status, 'error');
    assert.equal(ok.status, 'done');
    assert.ok(run.messages.some((m) => m.role === 'system' && m.content.includes('已打断上一轮回复')));
    const ev = run.events.find((e) => e.type === 'chat_interrupted');
    assert.ok(ev, 'the interrupt is in the session log');
    assert.match(ev.message, /停掉 1 条进行中的回复（slow）/);
    assert.equal(ev.turnId, ok.replyTo, 'tied to the new instruction');
  });

  test('retracting a message stops its turn, hides it, and takes its file changes back out', async () => {
    const id = room(makeRepo('steer-retract'));
    await engine.sendChatMessage(id, { content: '@m1 加一行', targetProviderIds: ['m1'], editMode: true });
    let run = await waitForRun(() => engine.getRun(id), settled(1));
    const view = path.join(run.collab!.viewPath, 'notes.txt');
    assert.equal(read(view), 'one\n');
    const userMsg = run.messages.find((m) => m.role === 'user')!;

    run = await engine.retractMessage(id, userMsg.id);
    assert.equal(run.messages.find((m) => m.id === userMsg.id)!.retracted, true);
    assert.equal(replies(run)[0].retracted, true);
    assert.equal(replies(run)[0].worktree?.status, 'reverted');
    assert.ok(!fs.existsSync(view), 'the file it added is gone from the branch');
    assert.match(run.messages[run.messages.length - 1].content, /已撤回一条消息和它引出的 1 条回复/);
    const retracted = run.events.find((e) => e.type === 'chat_retracted');
    assert.ok(retracted && retracted.turnId === userMsg.id);
    assert.match(retracted.message, /撤回了一条消息「@m1 加一行」/);
    const reverted = run.events.find((e) => e.type === 'chat_reverted');
    assert.ok(reverted, 'the reverted files are in the session log');
    assert.match(reverted.message, /notes\.txt/);

    // later members do not see it
    await engine.sendChatMessage(id, { content: '@echo 刚才说了什么', targetProviderIds: ['echo'] });
    run = await waitForRun(() => engine.getRun(id), settled(2));
    assert.doesNotMatch(replies(run)[1].content, /@m1 加一行/);
    await assert.rejects(engine.retractMessage(id, replies(run)[1].id), /只能撤回自己发的消息/);
  });

  test('retracting while the reply is still running stops it', async () => {
    const id = room();
    await engine.sendChatMessage(id, { content: '@slow 慢慢做', targetProviderIds: ['slow'] });
    await waitForRun(() => engine.getRun(id), (r) => replies(r).some((m) => m.logs.length > 0));
    const userMsg = engine.getRun(id)!.messages.find((m) => m.role === 'user')!;
    const run = await engine.retractMessage(id, userMsg.id);
    assert.equal(replies(run)[0].status, 'error');
    assert.equal(replies(run)[0].content, '已撤回');
    assert.match(run.events.find((e) => e.type === 'chat_retracted')!.message, /其中 1 条还在进行，已停掉/);
  });
});
