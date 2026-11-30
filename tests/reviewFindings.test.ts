import { fakeProvider, makeRepo, node, reqNode, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { WorkflowNodeConfig } from '../shared/types.js';
import { hasMention, mentionTokens, removeMention } from '../shared/mentions.js';
import { engine } from '../server/engine.js';
import { getRunDir, loadWorkflow, saveProviders, saveWorkflow } from '../server/store.js';

saveProviders([fakeProvider('ok', 'ok', 'fine'), fakeProvider('slow', 'slow', '20')]);

function start(nodes: WorkflowNodeConfig[], executionMode: 'mock' | 'real', repoPath = tmpRoot) {
  saveWorkflow({ ...loadWorkflow(), nodes, edges: [] });
  const run = engine.createAndStartRun({ title: 't', requirement: 'test', repoPath, executionMode, startWorkflow: true });
  return { id: run.id, get: () => engine.getRun(run.id) };
}
const finished = (r: { status: string }) => r.status === 'completed' || r.status === 'failed';

describe('fixes from the code review', () => {
  test('a dry run does not write files', async () => {
    const repo = makeRepo('review-dry-write');
    const target = path.join(repo, 'out.md');
    fs.writeFileSync(target, 'keep me\n');
    const { get } = start([reqNode(), node('w', 'file_write', ['user_requirement'], { targetFilePath: 'out.md' })], 'mock', repo);
    const run = await waitForRun(get, finished);
    assert.equal(run.nodes.w.status, 'completed', run.nodes.w.error);
    assert.equal(fs.readFileSync(target, 'utf8'), 'keep me\n', 'existing file untouched');
    assert.match(run.nodes.w.output, /演练模式下没有写入/);
  });

  test('a chat message while a dry run waits for approval does not turn it into a real run', async () => {
    const { id, get } = start(
      [
        reqNode(),
        node('gate', 'human_gate', ['user_requirement']),
        node('h', 'http', ['gate'], { httpUrl: 'http://127.0.0.1:9/hook', httpMethod: 'POST' }),
      ],
      'mock',
    );
    await waitForRun(get, (r) => r.nodes.gate?.status === 'waiting_approval');
    await engine.sendChatMessage(id, { content: '顺便问一句', executionMode: 'real' });
    assert.equal(get()!.executionMode, 'mock');
    engine.submitApproval(id, { decision: 'approved', nodeId: 'gate' });
    const run = await waitForRun(get, finished);
    assert.equal(run.nodes.h.status, 'completed', run.nodes.h.error);
    assert.match(run.nodes.h.output, /模拟 HTTP 请求成功/, 'the http step stayed a dry run');
  });

  test('deleting a room while a reply is running does not bring it back', async () => {
    const room = engine.createAndStartRun({ title: 't', requirement: '', repoPath: tmpRoot, executionMode: 'real', startWorkflow: false });
    await engine.sendChatMessage(room.id, { content: '@slow 慢慢说', targetProviderIds: ['slow'] });
    await waitForRun(() => engine.getRun(room.id), (r) => r.messages.some((m) => m.role === 'assistant' && m.logs.length > 0));
    assert.equal(engine.deleteRunRecord(room.id), true);
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(fs.existsSync(getRunDir(room.id)), false, 'not written back to disk');
    assert.equal(engine.getRun(room.id), null);
  });

  test('a member that no longer exists is an error, not someone else', async () => {
    const room = engine.createAndStartRun({ title: 't', requirement: '', repoPath: tmpRoot, executionMode: 'real', startWorkflow: false });
    await assert.rejects(engine.sendChatMessage(room.id, { content: 'hi', targetProviderIds: ['ghost'] }), /找不到成员「ghost」/);
    assert.equal(engine.getRun(room.id)!.messages.filter((m) => m.role === 'assistant').length, 0, 'nobody else answered');

    const { get } = start([reqNode(), node('n', 'llm', ['user_requirement'], { providerId: 'ghost' })], 'real');
    const run = await waitForRun(get, finished);
    assert.equal(run.nodes.n.status, 'failed');
    assert.match(run.nodes.n.error || '', /找不到成员「ghost」/);
  });

  test('an "@" inside an email address or domain is not a mention', () => {
    const text = '请联系 help@codex.example，或者 @Codex 看一下；@deep 也行';
    assert.equal(hasMention(text, 'codex'), true, 'the real one still counts');
    assert.equal(hasMention('请联系 help@codex.example', 'codex'), false);
    assert.equal(hasMention('看 @codex.example.com', 'codex'), false, 'a domain');
    assert.equal(hasMention('@Codex帮我看看', 'codex'), true, 'Chinese right after the name is fine');
    assert.equal(hasMention('@codexcli 在吗', 'codex'), false, 'a longer word is someone else');
    assert.deepEqual(mentionTokens('mail a@b.com and @deep, @全员。'), ['deep', '全员']);
    assert.equal(removeMention('@codex 和 me@codex.io', 'codex').trim(), '和 me@codex.io');
  });
});
