import { delay, fakeProvider, node, reqNode, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { WorkflowEngine } from '../server/engine.js';
import { loadWorkflow, saveProviders, saveWorkflow } from '../server/store.js';
import { runProviderCli } from '../server/cliRunner.js';

// The quiet window has a 30s floor, so these take ~35s; they run in parallel with the other files.
describe('CLI timeout = no output for a while', { timeout: 120_000, concurrency: true }, () => {
  test('a long task that keeps printing is not killed; a silent one is', async () => {
    const talker = runProviderCli(fakeProvider('talker', 'slow', '35', { timeoutSec: 30 }), 'go', { cwd: tmpRoot });
    const silent = runProviderCli(fakeProvider('silent', 'silent', '45', { timeoutSec: 30 }), 'go', { cwd: tmpRoot });
    const [t, s] = await Promise.allSettled([talker, silent]);

    assert.equal(t.status, 'fulfilled', t.status === 'rejected' ? String(t.reason) : '');
    assert.match((t as PromiseFulfilledResult<{ output: string }>).value.output, /slow but steady: done/);

    assert.equal(s.status, 'rejected');
    assert.match(String((s as PromiseRejectedResult).reason), /已连续 30s 没有任何输出/);
  });

  test('a timed-out workflow node blocks its dependents but not an independent chain', async () => {
    const waiting = fakeProvider('workflow-timeout', 'silent', '45', { timeoutSec: 30 });
    saveProviders([waiting]);
    saveWorkflow({ ...loadWorkflow(), edges: [], nodes: [
      reqNode(),
      node('bad', 'llm', ['user_requirement'], { providerId: waiting.id, retries: 0 }),
      delay('after_timeout_only', ['bad'], 1),
      delay('side', ['user_requirement'], 31),
      delay('after_side', ['side'], 1),
    ] });
    const engine = new WorkflowEngine();
    const { id } = engine.createAndStartRun({ repoPath: tmpRoot, requirement: 'parallel recovery', executionMode: 'real' });
    const run = await waitForRun(() => engine.getRun(id), (r) => r.status === 'failed', 45_000);
    assert.match(run.nodes.bad.error || '', /30s/);
    assert.equal(run.nodes.after_timeout_only.status, 'idle');
    assert.equal(run.nodes.after_side.status, 'completed');
    assert.ok(Date.parse(run.nodes.after_side.startedAt!) >= Date.parse(run.nodes.bad.finishedAt!));
  });
});
