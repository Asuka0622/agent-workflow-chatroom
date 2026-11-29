import { fakeProvider, makeRepo, node, reqNode, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { WorkflowNodeConfig } from '../shared/types.js';
import { engine } from '../server/engine.js';
import { getRunDir, loadWorkflow, saveProviders, saveWorkflow, updateMemberQuota } from '../server/store.js';

saveProviders([
  fakeProvider('ok', 'ok', 'backup'),
  fakeProvider('app-a', 'append', 'A'),
  fakeProvider('app-b', 'append', 'B'),
  fakeProvider('flaky', 'flaky', path.join(tmpRoot, 'flaky.count')),
  fakeProvider('limited', 'e429'),
  fakeProvider('usedup', 'ok', 'usedup'),
  fakeProvider('missing', 'ok', '', { command: 'rinne-no-such-cli-xyz', args: [] }),
  fakeProvider('long', 'long'),
  fakeProvider('writer', 'write'),
]);

function start(nodes: WorkflowNodeConfig[], repoPath = tmpRoot) {
  saveWorkflow({ ...loadWorkflow(), nodes, edges: [] });
  const run = engine.createAndStartRun({ title: 't', requirement: 'test', repoPath, executionMode: 'real', startWorkflow: true });
  return { id: run.id, get: () => engine.getRun(run.id) };
}
const finished = (r: { status: string }) => r.status === 'completed' || r.status === 'failed';
const llm = (id: string, providerId: string, extra: Partial<WorkflowNodeConfig> = {}) =>
  node(id, 'llm', ['user_requirement'], { providerId, promptTemplate: '{{requirement}}', ...extra });
const recoveryLog = (logs: string[]) => logs.filter((l) => l.includes('[容错]')).join('\n');

describe('model node recovery', () => {
  test('a transient failure is retried and then succeeds', async () => {
    const { get } = start([reqNode(), llm('n', 'flaky', { retries: 1 })]);
    const run = await waitForRun(get, finished, 30_000);
    assert.equal(run.nodes.n.status, 'completed');
    assert.match(run.nodes.n.output, /OK on second try/);
    assert.match(recoveryLog(run.nodes.n.logs), /第 1 次失败.*5s 后自动重试/);
  });

  test('a rate limit switches to the fallback member without retrying', async () => {
    const { get } = start([reqNode(), llm('n', 'limited', { retries: 2, fallbackProviderId: 'ok' })]);
    const run = await waitForRun(get, finished);
    assert.equal(run.nodes.n.status, 'completed');
    assert.equal(run.nodes.n.providerUsed, 'ok');
    assert.equal(run.messages.find((m) => m.stageId === 'n')?.senderName, 'ok', 'the reply is credited to the fallback');
    assert.match(recoveryLog(run.nodes.n.logs), /额度不足或被限流.*429/s);
    assert.doesNotMatch(recoveryLog(run.nodes.n.logs), /重试/);
  });

  test('a member whose subscription window is used up is skipped up front', async () => {
    updateMemberQuota('usedup', { mode: 'subscription', usedPercent: 99, balanceSource: 'api', balanceCheckedAt: new Date().toISOString() });
    const { get } = start([reqNode(), llm('n', 'usedup', { fallbackProviderId: 'ok' })]);
    const run = await waitForRun(get, finished);
    assert.equal(run.nodes.n.status, 'completed');
    assert.equal(run.nodes.n.output.trim(), 'OK from backup');
    assert.match(recoveryLog(run.nodes.n.logs), /已用 99%，直接改用 ok/);
  });

  test('a CLI that cannot run is not retried', async () => {
    const t0 = Date.now();
    const { get } = start([reqNode(), llm('n', 'missing', { retries: 3 })]);
    const run = await waitForRun(get, finished);
    assert.equal(run.status, 'failed');
    assert.match(recoveryLog(run.nodes.n.logs), /无法运行/);
    assert.ok(Date.now() - t0 < 4000, 'no back-off waits');
  });
});

describe('code edits in an isolated worktree', () => {
  test('the node edits only its worktree; its change joins the run’s collaboration branch, applied in one go', async () => {
    const repo = makeRepo('engine-wt');
    const { id, get } = start([reqNode(), llm('dev', 'writer', { codeEdits: true })], repo);
    const run = await waitForRun(get, finished);
    const wt = run.nodes.dev.worktree!;
    assert.equal(run.nodes.dev.status, 'completed');
    assert.equal(wt.status, 'collab');
    assert.deepEqual(wt.files, ['agent-notes.txt']);
    assert.ok(!fs.existsSync(path.join(repo, 'agent-notes.txt')), 'repo untouched until applied');
    assert.match(run.nodes.dev.output, /已并入协作分支/);
    assert.match(run.nodes.dev.output, /\+\+\+ b\/agent-notes\.txt/, 'downstream steps get the diff');
    await assert.rejects(engine.resolveNodeWorktree(id, 'dev', 'merge'), /应用到工作区/);

    const applied = await engine.resolveCollabBranch(id, 'apply');
    assert.equal(applied.collab?.status, 'applied');
    assert.equal(applied.nodes.dev.worktree?.status, 'merged');
    assert.ok(fs.existsSync(path.join(repo, 'agent-notes.txt')));
  });

  test('a code step after another one starts from its changes', async () => {
    const repo = makeRepo('engine-wt-chain');
    const { get } = start(
      [
        reqNode(),
        llm('first', 'app-a', { codeEdits: true }),
        node('second', 'llm', ['first'], { providerId: 'app-b', codeEdits: true }),
      ],
      repo,
    );
    const run = await waitForRun(get, finished);
    assert.equal(run.nodes.second.status, 'completed', run.nodes.second.error);
    const notes = fs.readFileSync(path.join(run.collab!.viewPath, 'notes.txt'), 'utf8').replace(/\r/g, '');
    assert.equal(notes, 'A\nB\n', 'the second step appended to the first step’s file');
    assert.ok(!fs.existsSync(path.join(repo, 'notes.txt')));
  });
});

describe('context between nodes', () => {
  test('long upstream output reaches auto nodes as its handoff summary only', async () => {
    const { id, get } = start([
      reqNode(),
      llm('writer', 'long'),
      node('d_auto', 'llm', ['writer'], { providerId: 'ok' }),
      node('d_full', 'llm', ['writer'], { providerId: 'ok', inputMode: 'full' }),
      node('d_none', 'llm', ['writer'], { providerId: 'ok', inputMode: 'none' }),
      node('d_ref', 'llm', ['writer'], { providerId: 'ok', inputMode: 'summary', promptTemplate: '{{full.writer}}' }),
    ]);
    const run = await waitForRun(get, finished);
    assert.equal(run.status, 'completed');
    const prompt = (n: string) => fs.readFileSync(path.join(getRunDir(id), 'artifacts', `${n}.prompt.txt`), 'utf8');
    const body = '这是很长的方案正文。'.repeat(50);

    assert.match(prompt('writer'), /【交接要求】/, 'a node that feeds others is asked for a handoff');
    assert.doesNotMatch(prompt('d_auto'), /【交接要求】/, 'leaf nodes are not');
    assert.match(prompt('d_auto'), /采用方案 A/);
    assert.ok(!prompt('d_auto').includes(body), 'auto does not carry the full body');
    assert.ok(prompt('d_auto').length < 1000);
    assert.ok(prompt('d_full').includes(body));
    assert.doesNotMatch(prompt('d_none'), /采用方案 A/);
    assert.ok(prompt('d_ref').includes(body), '{{full.x}} overrides the summary setting');
    assert.ok(run.nodes.d_auto.logs.some((l) => l.includes('[上下文]')), 'prompt size is logged');
  });
});
