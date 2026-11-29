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
export const GIT_IDENTITY = ['-c', 'user.name=RINNE RELAY', '-c', 'user.email=rinne-relay@localhost'];
const MAX_DIFF_CHARS = 400_000;

export async function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
  });
  return stdout;
}

export function gitError(err: unknown): string {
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
export function worktreeRoot(repoTop: string): string {
  const dataDir = process.env.AGENT_WORKFLOW_DATA_DIR
    ? path.resolve(process.env.AGENT_WORKFLOW_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  const base = path.join(dataDir, 'worktrees');
  if (!isInside(base, repoTop)) return path.join(base, path.basename(repoTop));
  return path.join(path.dirname(repoTop), '.rinne-worktrees', path.basename(repoTop));
}

/** The real long path: 8.3 short names (ADMINI~1) expanded, so it matches how agents resolve files. */
export function longPath(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}

export const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) || 'node';

/** `base`: the commit to start from (default HEAD), e.g. the tip of the run's collaboration branch. */
export async function createNodeWorktree(
  repoPath: string,
  runId: string,
  nodeId: string,
  opts: { base?: string } = {},
): Promise<NodeWorktree> {
  const repoTop = await gitTopLevel(repoPath);
  if (!repoTop) throw new Error(`「${repoPath}」不是 git 仓库，无法创建独立工作区`);
  const baseCommit = (await git(repoTop, ['rev-parse', opts.base || 'HEAD'])).trim();
  const branch = `rinne/${safe(runId)}/${safe(nodeId)}`;
  const wtPath = path.join(worktreeRoot(repoTop), safe(runId), safe(nodeId));

  // a rerun of the same node starts from a fresh worktree
  await removeWorktreeQuietly(repoTop, wtPath, branch);
  fs.mkdirSync(path.dirname(wtPath), { recursive: true });
  await git(repoTop, ['worktree', 'add', '-b', branch, wtPath, baseCommit]);

  // keep the same sub-folder the run points at (repoPath may be below the repo root). Ask git for the
  // prefix instead of comparing paths: 8.3 short names, casing and symlinks would break path.relative.
  const prefix = (await git(repoPath, ['rev-parse', '--show-prefix'])).trim().replace(/\/$/, '');
  // Agents check that the files they edit are inside their working folder; with a short-name cwd every
  // edit looks like it is outside, and gets refused. So hand them the long path.
  const realWt = longPath(wtPath);
  const cwd = prefix ? path.join(realWt, ...prefix.split('/')) : realWt;
  return {
    repoTop,
    path: realWt,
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
  let headCommit: string | undefined;
  if (files.length > 0) {
    await git(wt.path, [...GIT_IDENTITY, 'commit', '--no-verify', '-q', '-m', message]);
    headCommit = (await git(wt.path, ['rev-parse', 'HEAD'])).trim();
  }
  return {
    ...wt,
    headCommit,
    status: files.length > 0 ? 'ready' : 'empty',
    filesChanged: files.length,
    insertions,
    deletions,
    files: files.slice(0, 200),
  };
}

export async function worktreeDiff(wt: NodeWorktree): Promise<string> {
  // after joining the collaboration branch the piece's own branch is gone; its commit is not
  const diff = await git(wt.repoTop, ['diff', `${wt.baseCommit}..${wt.headCommit || wt.branch}`]);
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

/**
 * Fingerprint of the files git sees as changed or untracked in the repo holding `dir`: path → status +
 * size + mtime. Comparing two snapshots shows what someone wrote in between, including a second edit to a
 * file that was already dirty. Null when `dir` is not in a git repo.
 */
export async function snapshotWorkspace(dir: string): Promise<Map<string, string> | null> {
  const top = await gitTopLevel(dir);
  if (!top) return null;
  let out: string;
  try {
    out = await git(top, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  } catch {
    return null;
  }
  const snap = new Map<string, string>();
  const entries = out.split('\0').filter(Boolean);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const code = e.slice(0, 2);
    const file = e.slice(3);
    if (code.startsWith('R') || code.startsWith('C')) i++; // the next entry is the rename source
    let sig = code;
    try {
      const st = fs.statSync(path.join(top, file));
      sig += `:${st.size}:${Math.round(st.mtimeMs)}`;
    } catch {
      sig += ':gone';
    }
    snap.set(file, sig);
  }
  return snap;
}

/** Files whose snapshot entry appeared, disappeared or changed between `before` and `after`. */
export function diffSnapshots(before: Map<string, string>, after: Map<string, string>): string[] {
  const changed = new Set<string>();
  for (const [file, sig] of after) if (before.get(file) !== sig) changed.add(file);
  for (const file of before.keys()) if (!after.has(file)) changed.add(file);
  return [...changed].sort();
}

export async function discardNodeWorktree(wt: NodeWorktree): Promise<NodeWorktree> {
  await removeWorktreeQuietly(wt.repoTop, wt.path, wt.branch);
  return { ...wt, status: 'discarded', error: undefined };
}

export async function removeWorktreeQuietly(repoTop: string, wtPath: string, branch: string): Promise<void> {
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
