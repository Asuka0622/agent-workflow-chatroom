/**
 * Per-node git worktrees: a model node that may edit code runs in its own worktree on its own branch,
 * so parallel nodes never overwrite each other and the user's checkout is untouched until they merge.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { NodeWorktree } from '../shared/types.js';

const execFileAsync = promisify(execFile);
const GIT_IDENTITY = ['-c', 'user.name=RINNE RELAY', '-c', 'user.email=rinne-relay@localhost'];
const MAX_DIFF_CHARS = 400_000;

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return stdout;
}

function gitError(err: unknown): string {
  const e = err as { stdout?: string; stderr?: string; message?: string };
  const lines = `${e.stdout || ''}\n${e.stderr || ''}`
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  // merge conflicts are reported on stdout as "CONFLICT (content): Merge conflict in <file>"
  const conflicts = lines.filter((l) => l.startsWith('CONFLICT'));
  if (conflicts.length > 0) return conflicts.slice(0, 10).join('\n');
  return (lines.length ? lines : [e.message || String(err)]).slice(-6).join('\n');
}

/** Top-level folder of the git repo that contains `dir`, or null when it is not a git repo. */
export async function gitTopLevel(dir: string): Promise<string | null> {
  try {
    return path.resolve((await git(dir, ['rev-parse', '--show-toplevel'])).trim());
  } catch {
    return null;
  }
}

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Worktrees live under the app's data folder, or next to the repo when the data folder is inside it. */
function worktreeRoot(repoTop: string): string {
  const dataDir = process.env.AGENT_WORKFLOW_DATA_DIR
    ? path.resolve(process.env.AGENT_WORKFLOW_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  const base = path.join(dataDir, 'worktrees');
  if (!isInside(base, repoTop)) return path.join(base, path.basename(repoTop));
  return path.join(path.dirname(repoTop), '.rinne-worktrees', path.basename(repoTop));
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) || 'node';

export async function createNodeWorktree(repoPath: string, runId: string, nodeId: string): Promise<NodeWorktree> {
  const repoTop = await gitTopLevel(repoPath);
  if (!repoTop) throw new Error(`「${repoPath}」不是 git 仓库，无法创建独立工作区`);
  const baseCommit = (await git(repoTop, ['rev-parse', 'HEAD'])).trim();
  const branch = `rinne/${safe(runId)}/${safe(nodeId)}`;
  const wtPath = path.join(worktreeRoot(repoTop), safe(runId), safe(nodeId));

  // a rerun of the same node starts from a fresh worktree
  await removeWorktreeQuietly(repoTop, wtPath, branch);
  fs.mkdirSync(path.dirname(wtPath), { recursive: true });
  await git(repoTop, ['worktree', 'add', '-b', branch, wtPath, baseCommit]);

  // keep the same sub-folder the run points at (repoPath may be below the repo root). Ask git for the
  // prefix instead of comparing paths: 8.3 short names, casing and symlinks would break path.relative.
  const prefix = (await git(repoPath, ['rev-parse', '--show-prefix'])).trim().replace(/\/$/, '');
  const cwd = prefix ? path.join(wtPath, ...prefix.split('/')) : wtPath;
  return {
    repoTop,
    path: wtPath,
    cwd,
    branch,
    baseCommit,
    status: 'ready',
    filesChanged: 0,
    insertions: 0,
    deletions: 0,
    files: [],
  };
}

/** Commit whatever the agent changed onto the node's branch and record the change summary. */
export async function finalizeNodeWorktree(wt: NodeWorktree, message: string): Promise<NodeWorktree> {
  await git(wt.path, ['add', '-A']);
  const numstat = (await git(wt.path, ['diff', '--cached', '--numstat', wt.baseCommit])).trim();
  const files: string[] = [];
  let insertions = 0;
  let deletions = 0;
  for (const line of numstat ? numstat.split('\n') : []) {
    const [ins, del, ...name] = line.split('\t');
    files.push(name.join('\t'));
    insertions += Number(ins) || 0;
    deletions += Number(del) || 0;
  }
  if (files.length > 0) {
    await git(wt.path, [...GIT_IDENTITY, 'commit', '--no-verify', '-q', '-m', message]);
  }
  return {
    ...wt,
    status: files.length > 0 ? 'ready' : 'empty',
    filesChanged: files.length,
    insertions,
    deletions,
    files: files.slice(0, 200),
  };
}

export async function worktreeDiff(wt: NodeWorktree): Promise<string> {
  const diff = await git(wt.repoTop, ['diff', `${wt.baseCommit}..${wt.branch}`]);
  return diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, MAX_DIFF_CHARS)}\n…（差异过长，已截断）` : diff;
}

/** Merge the node's branch into whatever is checked out in the user's repo. Conflicts are rolled back. */
export async function mergeNodeWorktree(wt: NodeWorktree): Promise<NodeWorktree> {
  try {
    await git(wt.repoTop, [...GIT_IDENTITY, 'merge', '--no-ff', '--no-edit', wt.branch]);
  } catch (err) {
    const detail = gitError(err);
    try {
      await git(wt.repoTop, ['merge', '--abort']);
    } catch {
      // nothing to abort (e.g. git refused to start because of local changes)
    }
    return { ...wt, status: 'conflict', error: detail };
  }
  await removeWorktreeQuietly(wt.repoTop, wt.path, wt.branch);
  return { ...wt, status: 'merged', error: undefined };
}

export async function discardNodeWorktree(wt: NodeWorktree): Promise<NodeWorktree> {
  await removeWorktreeQuietly(wt.repoTop, wt.path, wt.branch);
  return { ...wt, status: 'discarded', error: undefined };
}

async function removeWorktreeQuietly(repoTop: string, wtPath: string, branch: string): Promise<void> {
  try {
    await git(repoTop, ['worktree', 'remove', '--force', wtPath]);
  } catch {
    // not registered (first run) or already gone
  }
  try {
    await git(repoTop, ['worktree', 'prune']);
  } catch {
    // ignore
  }
  if (branch) {
    try {
      await git(repoTop, ['branch', '-D', branch]);
    } catch {
      // branch did not exist
    }
  }
}
