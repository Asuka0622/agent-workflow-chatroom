import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { defaultWorkspaceDir, initializePackagedWorkspace } from '../server/defaultWorkspace.js';

const mkdir = (name: string) => {
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

test('CLI/dev retains its launch directory; an unusable packaged workspace is never accepted', () => {
  assert.equal(defaultWorkspaceDir(), process.cwd());
  const profile = mkdir('occupied-profile');
  const occupied = path.join(profile, 'Workspace');
  fs.writeFileSync(occupied, 'existing contents');
  assert.throws(() => initializePackagedWorkspace(profile));
  assert.equal(fs.readFileSync(occupied, 'utf8'), 'existing contents');
  assert.equal(defaultWorkspaceDir(), process.cwd());
  const linked = mkdir('linked-profile');
  fs.symlinkSync(profile, path.join(linked, 'Workspace'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => initializePackagedWorkspace(linked), /普通目录/);
  assert.equal(defaultWorkspaceDir(), process.cwd());
});

async function withPackagedBackend(profile: string, cwd: string, run: (url: string) => Promise<void>) {
  const child = fork(path.join(__dirname, 'fixtures/workspace-server.ts'), [profile], {
    cwd, execArgv: ['--import', pathToFileURL(require.resolve('tsx')).href],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    env: { ...process.env, AGENT_WORKFLOW_DATA_DIR: path.join(profile, 'data') },
  });
  const exited = once(child, 'exit');
  try {
    const [msg] = await Promise.race([
      once(child, 'message'),
      exited.then(([code]) => { throw new Error('backend exited before ready: ' + code); }),
    ]);
    assert.ok(msg.port, msg.error);
    await run('http://127.0.0.1:' + msg.port);
  } finally {
    if (child.connected) child.disconnect();
    const [code] = await exited;
    assert.equal(code, 0, 'backend should terminate without killing it');
  }
}

test('a first room and files survive portable extraction-directory changes; saved project choices are untouched', async () => {
  const profile = mkdir('桌面 profile');
  const first = mkdir('tmp-random-A');
  const second = mkdir('tmp-random-B');
  const selected = mkdir('自选 workspace');
  const stable = path.join(profile, 'Workspace');
  let selectedId = '', firstRoomId = '', legacyId = '';
  async function createRoom(url: string, repoPath?: string) {
    const res = await fetch(url + '/api/runs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '新协作会话', startWorkflow: false, repoPath }),
    });
    assert.equal(res.status, 201);
    return (await res.json()).run;
  }
  await withPackagedBackend(profile, first, async url => {
    const health = await (await fetch(url + '/api/health')).json();
    assert.equal(health.cwd, first, 'source launcher can still identify the actual process');
    assert.equal(health.defaultWorkspace, stable);
    assert.equal(health.dataDir, path.join(profile, 'data'));
    const initial = await createRoom(url, health.defaultWorkspace);
    firstRoomId = initial.id;
    assert.equal(initial.repoPath, stable);
    assert.equal((await createRoom(url)).repoPath, stable, 'API clients not specifying a path get the same default');
    selectedId = (await createRoom(url, selected)).id;
    const write = await fetch(url + '/api/workspace/write', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: 'keep.txt', content: 'retained' }),
    });
    assert.equal(write.status, 200);
    assert.equal(fs.readFileSync(path.join(stable, 'keep.txt'), 'utf8'), 'retained');
    assert.deepEqual(fs.readdirSync(first), []);
    legacyId = (await createRoom(url, first)).id; // old records have no origin marker
  });
  fs.rmdirSync(first); // NSIS removes its own empty extraction dir on normal exit
  await withPackagedBackend(profile, second, async url => {
    const health = await (await fetch(url + '/api/health')).json();
    assert.equal(health.cwd, second);
    assert.equal(health.defaultWorkspace, stable);
    assert.equal((await createRoom(url)).repoPath, stable);
    for (const [id, expected] of [[firstRoomId, stable], [selectedId, selected], [legacyId, first]]) {
      const { run } = await (await fetch(url + '/api/runs/' + id)).json();
      assert.equal(run.repoPath, expected, 'do not migrate persisted rooms by path heuristics');
    }
    assert.equal(fs.readFileSync(path.join(stable, 'keep.txt'), 'utf8'), 'retained');
    assert.ok(!fs.existsSync(first), 'reopening should not recreate an obsolete workspace');
    assert.deepEqual(fs.readdirSync(second), []);
  });
});
