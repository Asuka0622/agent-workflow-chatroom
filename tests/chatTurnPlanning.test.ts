import { fakeProvider, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatAttachment, ConnectedAgent } from '../shared/types.js';
import { MemberRouter, planConversation } from '../server/memberRouting.js';
import { prepareChatInput, prepareRecipientInput } from '../server/chatTurnInput.js';
import { engine } from '../server/engine.js';
import { agentHub } from '../server/agentHub.js';

function member(id: string, name: string, extra: Partial<ConnectedAgent> = {}): ConnectedAgent {
  return { id, name, online: true, busy: false, joinedAt: '', lastSeenAt: '', accentColor: '#000', ...extra };
}

function routerFor(agents: ConnectedAgent[]) {
  return new MemberRouter({ getAgent: id => agents.find(a => a.id === id), listAgents: () => agents });
}

test('direct selection is ordered, distinct, and never redirects a stale explicit ID', () => {
  const agents = [member('off', 'Offline', { online: false }), member('dupe', 'Live')];
  const router = routerFor(agents);
  const pool = [fakeProvider('fallback', 'ok'), fakeProvider('dupe', 'ok')];
  const chosen = router.directTargets(pool, ['dupe', 'fallback', 'dupe']);
  assert.deepEqual(chosen.map(a => a.shortName), ['Live', 'fallback']);
  assert.equal(chosen[0].isConnectedAgent, true);
  assert.equal(chosen[1].provider, pool[0]);
  assert.deepEqual(router.directTargets(pool), []);
  for (const blank of ['', ' ']) assert.throws(() => router.directTargets(pool, [blank]), /成员 ID 不能为空/);
  assert.throws(() => router.directTargets(pool, ['missing']), /找不到成员「missing」/);
  assert.equal(router.resolve(pool, '').id, 'dupe');
  agents[1].online = false;
  assert.equal(router.resolve(pool, '').id, 'fallback');
  agents.push(member('setup-agent', 'Named alias', { modelName: 'Codex CLI' }));
  assert.throws(() => router.directTargets(pool, ['setup-agent']), /选择 Codex 模型/);
  assert.throws(() => router.directTargets([fakeProvider('setup', 'ok', '', { command: 'codex' })], ['setup']), /选择 Codex 模型/);
});

test('relay mention parsing keeps overlap, email boundaries, exclusions and late membership changes', () => {
  const agents = [member('live', 'AWS Quick'), member('sender', 'Sender'),
    member('codex', 'OpenAI Codex'), member('off', 'Offline', { online: false })];
  const router = routerFor(agents);
  const pool = [fakeProvider('short', 'ok', '', { shortName: 'AWS' }),
    fakeProvider('live', 'ok', '', { shortName: 'Alias' }), fakeProvider('disabled', 'ok', '', { offline: true })];
  assert.deepEqual(router.mentioned('mail@aws.example @AWS Quick @Alias', 'sender', pool), ['live']);
  assert.deepEqual(router.mentioned('@all @Sender @Codex @Offline', 'sender', pool), ['live', 'short']);
  agents[3].online = true;
  assert.deepEqual(router.mentioned('@off', 'sender', pool), ['off']);
  const hint = router.relayHint(pool, 'sender', -1, 2);
  assert.match(hint, /无限互聊模式（第 3 轮/);
  assert.match(hint, /@AWS Quick、@Offline、@AWS、@Alias/);
  assert.doesNotMatch(hint, /@Sender|@disabled|@OpenAI Codex/);
});

test('web audience does not widen and desktop follow-ups check the current profile', () => {
  const desk = member('doubao-desktop-local', 'Desk');
  const web = member('deepseek-web-one', 'Web');
  const client = member('botapi-0123456789abcdef0123', 'Client');
  const router = routerFor([desk, web, client]);
  const selected = router.directTargets([fakeProvider('cli', 'ok')], [desk.id, web.id, client.id, 'cli']);
  const audience = router.audience(selected, 'group');
  assert.equal(audience.allowsMention('cli', web.id), true);
  assert.equal(audience.allowsMention('cli', 'deepseek-web-outside'), false);
  assert.equal(audience.allowsMention(web.id, 'not-directly-selected'), false);
  assert.equal(audience.allowsMention('cli', 'another-cli'), true);
  assert.equal(audience.allowsFollowUp(client.id), false);
  assert.equal(router.audience(selected, 'chat').allowsFollowUp(desk.id), false);
  assert.equal(audience.allowsFollowUp(desk.id), true);
  desk.relayProfile = { id: desk.id, mode: 'work', model: 'work' };
  assert.equal(audience.allowsFollowUp(desk.id), false);
});

test('explicit turn mode wins over inferred speech and attachments suppress relay even if unlimited', () => {
  const ordered = planConversation({ conversationMode: 'ordered', autoRelayMaxRounds: 3000 }, '自由发言', 2, 0);
  assert.deepEqual(ordered, { autoRelayMaxRounds: 999, relayEnabled: true, free: false, dialogue: true, ordered: true });
  assert.equal(planConversation({}, '自由发言', 3, 0).free, true);
  assert.equal(planConversation({}, '你俩互聊', 2, 0).dialogue, true);
  assert.equal(planConversation({}, '你俩互聊', 3, 0).dialogue, false);
  assert.deepEqual(planConversation({ conversationMode: 'free', autoRelayMaxRounds: -1 }, '', 2, 1),
    { autoRelayMaxRounds: -1, relayEnabled: false, free: false, dialogue: false, ordered: false });
  assert.equal(planConversation({ conversationMode: 'ordered', editMode: true }, '', 2, 0).dialogue, false);
  assert.equal(planConversation({ autoRelayMaxRounds: Number.NaN }, '', 1, 0).relayEnabled, false);
});

test('transcript stores bounded excerpts only; remote text omits local file paths', () => {
  const file: ChatAttachment = { id: 'upload', name: 'a.txt', workspaceFile: 'src/a.txt', mimeType: 'text/plain',
    size: 3, savedPath: '/LOCAL_NOT_FOR_REMOTE/a.txt', textContent: 'body' };
  const excerpt = { ...file, id: 'excerpt:quote', textContent: 'x'.repeat(12001) };
  const input = prepareChatInput({ content: '', attachments: [file, excerpt] });
  assert.equal(input.displayAttachments[0].textContent, undefined);
  assert.equal(input.displayAttachments[1].textContent?.length, 12000);
  assert.match(input.effectiveContent, /我上传的 2 个文件/);
  assert.match(input.contentWithAttachments, /LOCAL_NOT_FOR_REMOTE/);
  const remote = prepareRecipientInput('room', [], input, {}, 'real', () => undefined);
  assert.match(remote.context, /src\/a.txt/);
  assert.doesNotMatch(remote.context, /LOCAL_NOT_FOR_REMOTE/);
  assert.match(remote.proposal, /由用户预览并确认/);
  assert.throws(() => prepareChatInput({ content: '   ' }), /请输入消息内容或上传文件/);
});

test('a rejected interrupt leaves a queued chat turn running without appending or dispatching another', async t => {
  const room = engine.createAndStartRun({ title: 'Preflight', repoPath: tmpRoot, requirement: '', executionMode: 'real', startWorkflow: false });
  const active = agentHub.join({ id: 'active-peer', model: 'Active', roomId: room.id, trigger: { type: 'manual' } }).agent;
  const client = agentHub.join({ id: 'botapi-0123456789abcdef0123', model: 'Demo', roomId: room.id, trigger: { type: 'manual' } }).agent;
  try {
    const pickup = agentHub.waitForTask(active.id, 5);
    await engine.sendChatMessage(room.id, { content: 'first turn', targetProviderIds: [active.id] });
    const { task } = await pickup;
    assert.ok(task);
    assert.equal(room.status, 'running');
    const before = structuredClone(room);
    const dispatch = t.mock.method(agentHub, 'dispatchTask', () => { throw Error('must not dispatch'); });

    await assert.rejects(engine.sendChatMessage(room.id, {
      content: 'group message', targetProviderIds: [client.id], interrupt: true,
      repoPath: tmpRoot + '/unused-other-workspace', executionMode: 'mock',
    }), /单独/);
    assert.equal(room.repoPath, before.repoPath);
    assert.equal(room.executionMode, before.executionMode);
    assert.deepEqual(room.messages, before.messages);
    assert.deepEqual(room.events, before.events);
    assert.equal(dispatch.mock.callCount(), 0);
    assert.ok(agentHub.submitReply(active.id, { taskId: task.taskId, content: 'first turn finished' }));
    await waitForRun(() => engine.getRun(room.id), r => r.status === 'idle');
    assert.equal(room.messages.at(-1)?.content, 'first turn finished');
  } finally {
    engine.abortRun(room.id);
    for (const id of [active.id, client.id]) {
      agentHub.stopStandby(id);
      agentHub.leave(id);
    }
  }
});

test('a rejected first turn does not rename an empty room or set its workspace', async () => {
  const room = engine.createAndStartRun({ title: '新协作会话', repoPath: tmpRoot, executionMode: 'mock', startWorkflow: false });
  const before = structuredClone(engine.getRun(room.id));
  await assert.rejects(engine.sendChatMessage(room.id, {
    content: 'not a committed title', targetProviderIds: [''], executionMode: 'real', repoPath: tmpRoot + '/unused',
  }), /成员 ID 不能为空/);
  assert.deepEqual(room, before);
});
