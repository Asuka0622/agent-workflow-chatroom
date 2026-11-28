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
