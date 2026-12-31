/**
 * Stateful test workers get throwaway runtime, bridge and user config folders.
 * Import this module BEFORE anything from ../server.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProviderConfig, WorkflowNodeConfig, WorkflowRun } from '../shared/types.js';

export const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rinne-test-'));
const home = path.join(tmpRoot, 'home');
fs.mkdirSync(home);
Object.assign(process.env, {
  AGENT_WORKFLOW_DATA_DIR: path.join(tmpRoot, 'data'),
  CHATROOM_BRIDGE_DIR: path.join(tmpRoot, 'bridge'),
  HOME: home,
  USERPROFILE: home,
  APPDATA: path.join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
  CODEX_HOME: path.join(home, '.codex'),
  XDG_CONFIG_HOME: path.join(home, '.config'),
  GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
});
// Inherited development settings should not grant extra access or change test defaults.
for (const key of ['RINNE_ALLOWED_ROOTS', 'RINNE_ALLOWED_HOSTS', 'RINNE_MCP_TOKEN', 'CHATROOM_STANDBY_IDLE_HOURS']) {
  delete process.env[key];
}

process.once('exit', () => {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    console.warn('Unable to remove temporary test directory:', error);
  }
});

// the project compiles to CommonJS, so __dirname is available (tsx runs these files the same way)
export const FAKE_AGENT = path.join(__dirname, 'fixtures', 'fake-agent.mjs');

/** A CLI member backed by tests/fixtures/fake-agent.mjs. */
export function fakeProvider(id: string, mode: string, arg = '', extra: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id,
    name: id,
    shortName: id,
    accentColor: '#64748b',
    subscriptionHint: '',
    command: 'node',
    args: [FAKE_AGENT, mode, ...(arg ? [arg] : [])],
    inputMode: 'stdin',
    installCmd: '',
    loginCmd: '',
    docsHint: '',
    timeoutSec: 120,
    ...extra,
  };
}

const LANE: WorkflowNodeConfig['lane'] = 'human';

export function reqNode(): WorkflowNodeConfig {
  return { id: 'user_requirement', title: '需求', lane: LANE, kind: 'human_input', providerId: 'human', dependsOn: [], position: { x: 0, y: 0 } };
}

export function node(id: string, kind: WorkflowNodeConfig['kind'], deps: string[], extra: Partial<WorkflowNodeConfig> = {}): WorkflowNodeConfig {
  return { id, title: id, lane: LANE, kind, providerId: kind === 'human_gate' ? 'human' : 'system', dependsOn: deps, position: { x: 0, y: 0 }, ...extra };
}

export const delay = (id: string, deps: string[], sec: number) => node(id, 'delay', deps, { delaySeconds: sec });

/** Poll a run until `done(run)` is true (or fail after `timeoutMs`). */
export async function waitForRun(
  getRun: () => WorkflowRun | null,
  done: (run: WorkflowRun) => boolean,
  timeoutMs = 20_000,
): Promise<WorkflowRun> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const run = getRun();
    if (run && done(run)) return run;
    await new Promise((r) => setTimeout(r, 50));
  }
  const run = getRun();
  throw new Error(`timed out; run=${run?.status} nodes=${JSON.stringify(Object.fromEntries(Object.entries(run?.nodes || {}).map(([k, v]) => [k, v.status])))}`);
}

/** Records the first time each node reaches each status, in ms since `start()`. */
export function statusClock(getRun: () => WorkflowRun | null) {
  const t0 = Date.now();
  const seen: Record<string, Record<string, number>> = {};
  const timer = setInterval(() => {
    const run = getRun();
    for (const [id, st] of Object.entries(run?.nodes || {})) {
      seen[id] ??= {};
      seen[id][st.status] ??= Date.now() - t0;
    }
  }, 20);
  return {
    at: (id: string, status: string) => seen[id]?.[status],
    stop: () => clearInterval(timer),
  };
}

/** A fresh git repo with one commit and `src/app.txt`. */
export function makeRepo(name = 'repo'): string {
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'app.txt'), 'a\nb\nc\n');
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' });
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  return dir;
}

export function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' }).toString();
}
