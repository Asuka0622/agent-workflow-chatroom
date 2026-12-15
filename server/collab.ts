/**
 * Collaboration branch: one per room / workflow run, so members who change files see each other's work.
 *
 * - It starts from the user's workspace as it is: HEAD plus uncommitted changes, snapshotted into a commit
 *   with a temporary index (the user's index and files are never touched). Before each member starts,
 *   the workspace is snapshotted again, so what external agents wrote straight into it comes along too.
 * - Each member still edits in a worktree of its own, cut from the branch tip. When it finishes, its commit
 *   joins the branch with `git merge-tree` (no checkout needed): a fast-forward, or a real merge when
 *   another member landed first. A clash leaves that piece on its own branch and the branch unchanged.
 * - A read-only checkout of the tip (the "view") is what members without a worktree read.
 * - One piece can be taken back out later (a reverse three-way merge), keeping everything after it.
 * - "Apply" writes the members' changes into the workspace as a patch, uncommitted, for the user to review.
 */
import fs from 'node:fs';
import { deliveryRevision, sameDelivery, type DeliveryRevision } from '../shared/deliveryEvidence.js';
import os from 'node:os';
import path from 'node:path';
import type { CollabBranch, NodeWorktree, WorkflowRun } from '../shared/types.js';
import {
  GIT_IDENTITY,
  createNodeWorktree,
  git,
  gitTopLevel,
  longPath,
  removeWorktreeQuietly,
  safe,
  worktreeRoot,
} from './worktrees.js';

const MAX_DIFF_CHARS = 400_000;

// one change at a time per run: joins, reverts and applies all move the branch
const locks = new Map<string, Promise<unknown>>();
function serial<T>(runId: string, task: () => Promise<T>): Promise<T> {
  const prev = locks.get(runId) || Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  locks.set(runId, next.catch(() => undefined));
  return next;
}

const branchOf = (runId: string) => `rinne/${safe(runId)}/collab`;
const ref = (b: string) => `refs/heads/${b}`;

/** The workspace as a commit: HEAD plus every uncommitted change (tracked or not, .gitignore respected). */
async function snapshotWorkspace(repoTop: string, head: string): Promise<string> {
  const realIndex = path.resolve(repoTop, (await git(repoTop, ['rev-parse', '--git-path', 'index'])).trim());
  const tmp = path.join(os.tmpdir(), `rinne-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  try {
    // start from the real index so only changed files are re-hashed
    if (fs.existsSync(realIndex)) fs.copyFileSync(realIndex, tmp);
    const env = { GIT_INDEX_FILE: tmp };
    if (!fs.existsSync(tmp)) await git(repoTop, ['read-tree', head], env);
    await git(repoTop, ['add', '-A'], env);
    const tree = (await git(repoTop, ['write-tree'], env)).trim();
    if (tree === (await git(repoTop, ['rev-parse', `${head}^{tree}`])).trim()) return head;
    return (await git(repoTop, [...GIT_IDENTITY, 'commit-tree', tree, '-p', head, '-m', '工作区里还没提交的改动'])).trim();
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Three-way merge of commits without a checkout. `base` defaults to their merge base. */
async function mergeCommits(repoTop: string, ours: string, theirs: string, base?: string): Promise<{ tree: string } | { conflicts: string[] }> {
  const args = ['merge-tree', '--write-tree', '--name-only', '--no-messages'];
  if (base) args.push(`--merge-base=${base}`);
  args.push(ours, theirs);
  try {
    return { tree: (await git(repoTop, args)).trim().split('\n')[0] };
  } catch (err) {
    const out = String((err as { stdout?: string }).stdout || '').trim();
    if (!out) throw err;
    const [, ...files] = out.split('\n');
    return { conflicts: [...new Set(files.map((f) => f.trim()).filter(Boolean))] };
  }
}

async function moveBranch(c: CollabBranch, next: string): Promise<void> {
  await git(c.repoTop, ['update-ref', ref(c.branch), next, c.tip]);
  c.tip = next;
  await git(c.viewPath, ['checkout', '-q', '--detach', '-f', next]).catch(() => undefined);
  await summarize(c);
}

async function summarize(c: CollabBranch): Promise<void> {
  const numstat = (await git(c.repoTop, ['diff', '--numstat', c.workspaceCommit, c.tip])).trim();
  const files: string[] = [];
  let ins = 0;
  let del = 0;
  for (const line of numstat ? numstat.split('\n') : []) {
    const [a, d, ...name] = line.split('\t');
    files.push(name.join('\t'));
    ins += Number(a) || 0;
    del += Number(d) || 0;
  }
  Object.assign(c, { filesChanged: files.length, insertions: ins, deletions: del, files: files.slice(0, 200), updatedAt: new Date().toISOString() });
}

/** Fold what changed in the workspace since the last snapshot into the branch. */
async function syncWorkspace(c: CollabBranch): Promise<void> {
  const head = (await git(c.repoTop, ['rev-parse', 'HEAD'])).trim();
  const snap = await snapshotWorkspace(c.repoTop, head);
  const same = (await git(c.repoTop, ['rev-parse', `${snap}^{tree}`])).trim() === (await git(c.repoTop, ['rev-parse', `${c.workspaceCommit}^{tree}`])).trim();
  if (same) return;
  const merged = await mergeCommits(c.repoTop, c.tip, snap, c.workspaceCommit);
  if ('conflicts' in merged) return; // the workspace and a member changed the same lines: keep the branch as it is
  const commit = (await git(c.repoTop, [...GIT_IDENTITY, 'commit-tree', merged.tree, '-p', c.tip, '-p', snap, '-m', '同步工作区的改动'])).trim();
  c.workspaceCommit = snap;
  await moveBranch(c, commit);
}

async function viewCwdFor(repoPath: string, viewPath: string): Promise<string> {
  const prefix = (await git(repoPath, ['rev-parse', '--show-prefix'])).trim().replace(/\/$/, '');
  return prefix ? path.join(viewPath, ...prefix.split('/')) : viewPath;
}

/** The run's active branch, created on first use and synced with the workspace. Null when not a git repo. */
export function ensureCollab(run: WorkflowRun): Promise<CollabBranch | null> {
  return serial(run.id, async () => {
    const repoTop = await gitTopLevel(run.repoPath);
    if (!repoTop) return null;
    const c = run.collab;
    if (c && c.status === 'active' && path.resolve(c.repoTop) === path.resolve(repoTop)) {
      const alive = await git(repoTop, ['rev-parse', '--verify', '-q', ref(c.branch)]).then((s) => s.trim() === c.tip).catch(() => false);
      if (alive && fs.existsSync(c.viewPath)) {
        await syncWorkspace(c);
        return c;
      }
    }
    const head = (await git(repoTop, ['rev-parse', 'HEAD'])).trim();
    const snap = await snapshotWorkspace(repoTop, head);
    const branch = branchOf(run.id);
    const viewPath = path.join(worktreeRoot(repoTop), safe(run.id), 'collab-view');
    await removeWorktreeQuietly(repoTop, viewPath, '');
    await git(repoTop, ['update-ref', ref(branch), snap]);
    fs.mkdirSync(path.dirname(viewPath), { recursive: true });
    await git(repoTop, ['worktree', 'add', '-q', '--detach', viewPath, snap]);
    const realView = longPath(viewPath);
    const next: CollabBranch = {
      repoTop,
      branch,
      head,
      workspaceCommit: snap,
      tip: snap,
      viewPath: realView,
      viewCwd: await viewCwdFor(run.repoPath, realView),
      status: 'active',
      filesChanged: 0,
      insertions: 0,
      deletions: 0,
      files: [],
      pieces: 0,
      updatedAt: new Date().toISOString(),
    };
    run.collab = next;
    return next;
  });
}

/** A worktree for one member's turn, cut from the branch tip (everyone's work so far). */
export async function startPiece(run: WorkflowRun, pieceId: string): Promise<NodeWorktree> {
  const c = await ensureCollab(run);
  if (!c) throw new Error(`「${run.repoPath}」不是 git 仓库，无法创建独立工作区`);
  return createNodeWorktree(run.repoPath, run.id, pieceId, { base: c.tip });
}

/** After finalize: add a member's commit to the branch. Empty pieces are just removed. */
export function joinPiece(run: WorkflowRun, wt: NodeWorktree): Promise<NodeWorktree> {
  return serial(run.id, async () => {
    const c = run.collab;
    if (!wt.headCommit || !wt.filesChanged || !c || c.status !== 'active') {
      await removeWorktreeQuietly(wt.repoTop, wt.path, wt.branch);
      return { ...wt, status: wt.filesChanged ? 'discarded' : 'empty' };
    }
    let next = wt.headCommit;
    if (wt.baseCommit !== c.tip) {
      // someone else landed first: merge (both sides keep their changes)
      const merged = await mergeCommits(c.repoTop, c.tip, wt.headCommit);
      if ('conflicts' in merged) {
        await git(c.repoTop, ['worktree', 'remove', '--force', wt.path]).catch(() => undefined);
        return { ...wt, status: 'collab_conflict', error: `和协作分支上别人的改动冲突：${merged.conflicts.join('、')}。这份改动留在分支 ${wt.branch} 上。` };
      }
      next = (await git(c.repoTop, [...GIT_IDENTITY, 'commit-tree', merged.tree, '-p', c.tip, '-p', wt.headCommit, '-m', `并入：${wt.branch}`])).trim();
    }
    await moveBranch(c, next);
    c.pieces += 1;
    // the commit is reachable from the branch now; the piece's own worktree and branch can go
    await removeWorktreeQuietly(wt.repoTop, wt.path, wt.branch);
    return { ...wt, status: 'collab', error: undefined };
  });
}

/** Take one member's changes back out, keeping everything that came after. */
export function revertPiece(run: WorkflowRun, wt: NodeWorktree, label: string): Promise<NodeWorktree> {
  return serial(run.id, async () => {
    const c = run.collab;
    if (!c || c.status !== 'active' || !wt.headCommit) throw new Error('这条改动已经不在协作分支上了');
    // apply (piece → its base) onto the tip: a three-way merge with the piece as the base
    const merged = await mergeCommits(c.repoTop, c.tip, wt.baseCommit, wt.headCommit);
    if ('conflicts' in merged) {
      throw new Error(`后面有成员在它的基础上改了同一处（${merged.conflicts.join('、')}），没法单独撤回`);
    }
    const commit = (await git(c.repoTop, [...GIT_IDENTITY, 'commit-tree', merged.tree, '-p', c.tip, '-m', `撤回：${label}`])).trim();
    await moveBranch(c, commit);
    return { ...wt, status: 'reverted' };
  });
}

/** Bind the user's decision to the exact base and tip visible in the review. */
export function approveCollab(run: WorkflowRun, expected: DeliveryRevision): Promise<void> {
  return serial(run.id, async () => {
    const c = run.collab;
    if (!c || c.status !== 'active' || !c.filesChanged) throw new Error('没有可验收的协作分支改动');
    if (run.status !== 'completed') throw new Error('工作流完成后才可验收');
    const check = run.deliveryCheck;
    if (check?.status !== 'passed' || check.command !== run.checkCommand || !sameDelivery(check.revision, expected)) {
      throw new Error('请先对当前提交运行检查，且检查必须通过');
    }
    await assertCurrentDelivery(run, expected);
    if (run.status !== 'completed') throw new Error('工作流状态已变化，请稍后重新验收');
    run.deliveryApproval = {
      revision: expected,
      actor: 'human',
      approvedAt: new Date().toISOString(),
      filesChanged: c.filesChanged,
      insertions: c.insertions,
      deletions: c.deletions,
    };
  });
}

export async function assertCurrentDelivery(run: WorkflowRun, expected: DeliveryRevision): Promise<void> {
  const c = run.collab;
  if (!c || c.status !== 'active' || !sameDelivery(deliveryRevision(run), expected)) {
    throw new Error('协作分支版本已变化，请重新查看差异');
  }
  const repoTop = await gitTopLevel(run.repoPath);
  if (!repoTop || path.resolve(repoTop) !== path.resolve(c.repoTop)) throw new Error('工作区已切换，无法对原仓库改动验收或应用');
  const live = (await git(c.repoTop, ['rev-parse', '--verify', ref(c.branch)])).trim();
  if (live !== expected.commit || !sameDelivery(deliveryRevision(run), expected)) {
    throw new Error('协作分支版本已变化，请重新查看差异');
  }
}

export async function collabDiff(c: CollabBranch, from = c.workspaceCommit): Promise<string> {
  const diff = await git(c.repoTop, ['diff', '--no-ext-diff', '--no-textconv', from, c.tip, '--']);
  return diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, diff.lastIndexOf('\n', MAX_DIFF_CHARS))}\n…（差异过长，已截断）` : diff;
}

/** A piece's diff for the next member's prompt, cut to `max` characters. */
export async function pieceDiff(wt: NodeWorktree, max = 6000): Promise<string> {
  if (!wt.headCommit) return '';
  const diff = await git(wt.repoTop, ['diff', wt.baseCommit, wt.headCommit]).catch(() => '');
  return diff.length > max ? `${diff.slice(0, max)}\n…（差异过长，已截断）` : diff;
}

async function closeBranch(c: CollabBranch, status: 'applied' | 'discarded'): Promise<void> {
  await removeWorktreeQuietly(c.repoTop, c.viewPath, '');
  await git(c.repoTop, ['update-ref', '-d', ref(c.branch)]).catch(() => undefined);
  c.status = status;
  c.updatedAt = new Date().toISOString();
}

/**
 * Write the members' changes into the workspace, uncommitted. The workspace is synced first, so what is
 * applied is exactly the members' part. Files that cannot merge cleanly get conflict markers.
 */
export function applyCollab(run: WorkflowRun, requireApproval = false): Promise<CollabBranch> {
  return serial(run.id, async () => {
    const c = run.collab;
    if (!c || c.status !== 'active') throw new Error('这个会话没有进行中的协作分支');
    if (requireApproval) {
      const approval = run.deliveryApproval;
      const check = run.deliveryCheck;
      if (run.status !== 'completed' || !approval || check?.status !== 'passed' ||
          check.command !== run.checkCommand || !sameDelivery(check.revision, approval.revision)) {
        throw new Error('请先检查并验收当前协作分支');
      }
      await assertCurrentDelivery(run, approval.revision);
      const localHead = (await git(c.repoTop, ['rev-parse', 'HEAD'])).trim();
      const localSnapshot = await snapshotWorkspace(c.repoTop, localHead);
      const trees = await Promise.all([localSnapshot, c.workspaceCommit].map(async (commit) =>
        (await git(c.repoTop, ['rev-parse', `${commit}^{tree}`])).trim()));
      if (trees[0] !== trees[1]) {
        throw new Error('本地工作区已偏离验收时的基线。请保留本地改动，在原基线上应用，或重做并验收。');
      }
    } else {
      await syncWorkspace(c);
    }
    const patch = await git(c.repoTop, ['diff', '--binary', '--full-index', c.workspaceCommit, c.tip]);
    c.conflicts = undefined;
    if (patch.trim()) {
      const file = path.join(os.tmpdir(), `rinne-collab-${process.pid}-${Date.now()}.patch`);
      fs.writeFileSync(file, patch);
      try {
        try {
          await git(c.repoTop, ['apply', '--check', file]);
          await git(c.repoTop, ['apply', file]);
        } catch (err) {
          if (requireApproval) throw err;
          // the workspace moved on: merge file by file, leaving conflict markers where needed
          await git(c.repoTop, ['apply', '--3way', file]).catch(() => undefined);
          const unmerged = (await git(c.repoTop, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).trim();
          c.conflicts = unmerged ? unmerged.split('\n') : undefined;
        }
      } finally {
        fs.rmSync(file, { force: true });
      }
    }
    await closeBranch(c, 'applied');
    return c;
  });
}

export function discardCollab(run: WorkflowRun): Promise<CollabBranch> {
  return serial(run.id, async () => {
    const c = run.collab;
    if (!c || c.status !== 'active') throw new Error('这个会话没有进行中的协作分支');
    await closeBranch(c, 'discarded');
    return c;
  });
}

/** Where a member without its own worktree should read: the up-to-date view, or the workspace (falling back to cwd if stale). */
export async function readPathFor(run: WorkflowRun): Promise<string> {
  const safeRepo = run.repoPath && fs.existsSync(run.repoPath) ? run.repoPath : process.cwd();
  if (run.collab?.status !== 'active') return safeRepo;
  const c = await ensureCollab(run);
  return c?.viewCwd && fs.existsSync(c.viewCwd) ? c.viewCwd : safeRepo;
}
