import { fakeProvider, tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { runProviderCli } from '../server/cliRunner.js';

// The quiet window has a 30s floor, so these take ~35s; they run in parallel with the other files.
describe('CLI timeout = no output for a while', { timeout: 120_000 }, () => {
  test('a long task that keeps printing is not killed; a silent one is', async () => {
    const talker = runProviderCli(fakeProvider('talker', 'slow', '35', { timeoutSec: 30 }), 'go', { cwd: tmpRoot });
    const silent = runProviderCli(fakeProvider('silent', 'silent', '45', { timeoutSec: 30 }), 'go', { cwd: tmpRoot });
    const [t, s] = await Promise.allSettled([talker, silent]);

    assert.equal(t.status, 'fulfilled', t.status === 'rejected' ? String(t.reason) : '');
    assert.match((t as PromiseFulfilledResult<{ output: string }>).value.output, /slow but steady: done/);

    assert.equal(s.status, 'rejected');
    assert.match(String((s as PromiseRejectedResult).reason), /已连续 30s 没有任何输出/);
  });
});

test('cancelled Node members stop before delayed writes and produce no late logs', async () => {
  const controller = new AbortController();
  const logs: string[] = [];
  const { existsSync } = await import('node:fs');
  const { join } = await import('node:path');
  const task = runProviderCli(fakeProvider('cancel', 'append-slow', 'late'), 'go', {
    cwd: tmpRoot, signal: controller.signal,
    onLog: chunk => {
      logs.push(chunk);
      if (chunk.includes('thinking')) controller.abort();
    },
  });
  await assert.rejects(task, /手动终止/);
  const count = logs.length;
  await new Promise(resolve => setTimeout(resolve, 1850));
  assert.equal(logs.length, count);
  assert.equal(existsSync(join(tmpRoot, 'notes.txt')), false);
});
