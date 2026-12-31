// Run after npm run build: node --test tests/frontendProduction.mjs
// Verify actual production HTTP entry/chunks; no Electron, accounts, or provider calls.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
const optional = ['WorkflowTemplateCanvas', 'WorkbenchModal', 'GuideModal', 'InviteAgentModal', 'MemberProfileModal', 'ProvidersModal'];

test('production chat starts without optional panels or graph JS and serves every deferred chunk', { timeout: 30_000 }, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'rinne-frontend-'));
  const home = path.join(temp, 'home');
  await mkdir(home);
  const server = spawn(process.execPath, ['dist-server/server/index.js'], {
    cwd: root, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: '0', HOME: home, USERPROFILE: home,
      AGENT_WORKFLOW_DATA_DIR: path.join(temp, 'data'), CHATROOM_BRIDGE_DIR: path.join(temp, 'bridge') },
  });
  const lines = createInterface({ input: server.stdout });
  const stopped = once(server, 'exit');
  t.after(async () => {
    lines.close();
    if (server.exitCode === null && server.signalCode === null) server.kill();
    await stopped;
    await rm(temp, { recursive: true, force: true });
  });

  let base;
  for await (const line of lines) {
    const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (url) { base = url; break; }
  }
  assert.ok(base, 'production server did not report its loopback address');
  async function get(url) {
    const res = await fetch(new URL(url, base));
    assert.equal(res.status, 200, url);
    return res;
  }

  const html = await (await get('/')).text();
  const script = html.match(/<script[^>]*\bsrc="([^"]+\.js)"/)?.[1];
  assert.ok(script, 'missing application module script');
  const js = await (await get(script)).text();
  const panels = [...js.matchAll(/import\(["'](\.\/[^"']+\.js)["']\)/g)].map(m => m[1]);
  for (const name of optional) {
    assert.ok(!html.includes(name + '-'), name + ' must not be preloaded');
    const chunk = panels.find(file => file.startsWith('./' + name + '-'));
    assert.ok(chunk, name + ' should use a dynamic import');
    const res = await get(new URL(chunk, new URL(script, base)));
    assert.match(res.headers.get('content-type') || '', /javascript/, name);
  }
  assert.doesNotMatch(html, /xyflow-vendor-[^"]+\.js/);
});
