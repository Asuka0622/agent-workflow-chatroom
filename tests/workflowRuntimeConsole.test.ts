import { fakeProvider, node, reqNode, tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { runtimeText } from '../server/runtimeConsole.js';
import { ClaudeLiveParser, CodexLiveParser } from '../server/liveEvents.js';
import { startServer } from '../server/index.js';
import { saveProviders } from '../server/store.js';
import type { WorkflowDefinition, WorkflowRun } from '../shared/types.js';

test('runtime trace redacts common credentials without hiding ordinary commands', () => {
  assert.equal(runtimeText('npm run typecheck'), 'npm run typecheck');
  const dirty = 'TOKEN=exampleA --api-key "exampleB c" Authorization: Bearer exampleC https://u:exampleD@example.invalid/a?token=exampleE&ok=1';
  const clean = runtimeText(dirty);
  assert.ok(!clean.includes('exampleA') && !clean.includes('exampleB') && !clean.includes('exampleC') && !clean.includes('exampleD') && !clean.includes('exampleE'), clean);
  assert.ok(clean.includes('ok=1'));
});

test('structured CLI traces retain commands beyond the summary and redact credentials before displaying', () => {
  const cmd = 'node worker.mjs ' + 'folder/'.repeat(13) + ' --token hiddenFixture secret-suffix';
  const codex = new CodexLiveParser().feed(JSON.stringify({
    type: 'item.started', item: { id: 'command', type: 'command_execution', command: cmd },
  }))[0]?.step;
  const claude = new ClaudeLiveParser().feed(JSON.stringify({
    type: 'assistant', message: { content: [{ type: 'tool_use', id: 'command', name: 'Bash', input: { command: cmd } }] },
  }))[0]?.step;
  for (const step of [codex, claude]) {
    assert.equal(step?.status, 'running');
    assert.ok(step?.command);
    assert.ok(step.command?.endsWith('--token [redacted] secret-suffix'));
    assert.ok(!JSON.stringify(step).includes('hiddenFixture'));
    assert.ok(step.command.length > step.title.length);
  }
});

test('task HTTP stream reports a real CLI command and output before exit, then reports the failure', async () => {
  const cli = path.join(tmpRoot, 'runtime-fixture.mjs');
  writeFileSync(cli, [
    "process.stdin.resume();",
    "process.stdout.write('live runtime marker\\n');",
    "setTimeout(() => { process.stderr.write('fixture exit\\n'); process.exit(7); }, 650);",
  ].join('\n'));
  saveProviders([fakeProvider('runtime-fixture', 'unused', '', { args: [cli, '--token', 'fixtureSecretNeverVisible'] })]);
  const srv = await startServer({ port: 0, dataDir: path.join(tmpRoot, 'data') });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10_000);
  const base = `http://127.0.0.1:${srv.port}`;
  const post = (p: string, body: unknown) => fetch(base + p, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: abort.signal,
  });
  const wf: WorkflowDefinition = {
    id: 'runtime-test', name: 'Runtime test', description: '',
    nodes: [reqNode(), node('work', 'llm', ['user_requirement'], { providerId: 'runtime-fixture', retries: 0 })],
    edges: [{ id: 'input-work', source: 'user_requirement', target: 'work' }],
  };
  try {
    const created = await post('/api/runs', { repoPath: tmpRoot, executionMode: 'real', startWorkflow: false });
    assert.ok(created.ok, await created.clone().text());
    const { run } = await created.json() as { run: WorkflowRun };
    const res = await fetch(base + '/api/runs/' + run.id + '/stream', { signal: abort.signal });
    assert.ok(res.ok && res.body);
    const it = res.body.getReader();
    const runRes = await post('/api/runs/' + run.id + '/chat', { mode: 'workflow', content: 'Run local fixture', workflow: wf });
    assert.ok(runRes.ok, await runRes.clone().text());
    let buf = '';
    let sawCommand = false;
    let sawLiveOutput = false;
    const decoder = new TextDecoder();
    while (true) {
      const next = await it.read();
      assert.ok(!next.done, 'stream ended before observing failure');
      buf += decoder.decode(next.value, { stream: true });
      const events = buf.split('\n\n');
      buf = events.pop()!;
      for (const ev of events) {
        const line = ev.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        assert.ok(!line.includes('fixtureSecretNeverVisible'), 'runtime exposed CLI credential');
        const raw = JSON.parse(line.slice(6));
        const state = (raw.run ?? raw).nodes?.work;
        if (state?.status === 'running') {
          if (state.commandPreview?.includes('runtime-fixture.mjs') && state.commandPreview?.includes('[redacted]')) sawCommand = true;
          if (state.logs.some((l: string) => l.includes('live runtime marker'))) sawLiveOutput = true;
        }
        if (state?.status === 'failed') {
          assert.ok(sawCommand && sawLiveOutput, 'command and output must be observable while the CLI is still running');
          assert.ok(state.error, 'failure cause must appear');
          assert.ok(state.logs.some((l: string) => l.includes('fixture exit')));
          return;
        }
      }
    }
  } finally {
    clearTimeout(timer);
    abort.abort();
    srv.server.closeAllConnections();
    await srv.close();
  }
});
