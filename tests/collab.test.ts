import { git, makeRepo } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { WorkflowRun } from '../shared/types.js';
import { applyCollab, discardCollab, ensureCollab, joinPiece, pieceDiff, readPathFor, revertPiece, startPiece } from '../server/collab.js';
import { finalizeNodeWorktree } from '../server/worktrees.js';

const read = (p: string) => fs.readFileSync(p, 'utf8').replace(/\r/g, '');
const room = (repo: string, id: string) => ({ id, repoPath: repo }) as unknown as WorkflowRun;

/** One member's turn: start from the branch, write, finish, join. */
async function turn(run: WorkflowRun, id: string, edit: (cwd: string) => void) {
  const wt = await startPiece(run, id);
  edit(wt.cwd);
  return joinPiece(run, await finalizeNodeWorktree(wt, id));
}

describe('collaboration branch', () => {
  test('the next member starts from the previous one’s changes; the workspace is untouched until applied', async () => {
    const repo = makeRepo('collab-chain');
    const run = room(repo, 'chain');
    const a = await turn(run, 'a', (cwd) => fs.writeFileSync(path.join(cwd, 'src', 'feature.txt'), 'by A\n'));
    assert.equal(a.status, 'collab');
    let sawA = false;
    const b = await turn(run, 'b', (cwd) => {
      sawA = fs.existsSync(path.join(cwd, 'src', 'feature.txt'));
      fs.appendFileSync(path.join(cwd, 'src', 'feature.txt'), 'reviewed by B\n');
    });
    assert.ok(sawA, 'B sees A’s file');
    assert.equal(b.status, 'collab');
    assert.ok(!fs.existsSync(path.join(repo, 'src', 'feature.txt')), 'workspace untouched');
    assert.equal(read(path.join(await readPathFor(run), 'src', 'feature.txt')), 'by A\nreviewed by B\n', 'the view shows the tip');
    assert.deepEqual([run.collab!.filesChanged, run.collab!.pieces], [1, 2]);
    assert.match(await pieceDiff(a), /\+by A/);
    assert.equal(git(repo, 'status', '--porcelain').trim(), '', 'nothing staged or written in the workspace');
  });

  test('parallel members on different files both land; a clash stays on its own branch', async () => {
    const repo = makeRepo('collab-parallel');
    const run = room(repo, 'par');
    const w1 = await startPiece(run, 'p1');
    const w2 = await startPiece(run, 'p2');
    const w3 = await startPiece(run, 'p3');
    fs.writeFileSync(path.join(w1.cwd, 'src', 'app.txt'), 'a\nONE\nc\n');
    fs.writeFileSync(path.join(w2.cwd, 'src', 'other.txt'), 'two\n');
    fs.writeFileSync(path.join(w3.cwd, 'src', 'app.txt'), 'a\nTHREE\nc\n');
    assert.equal((await joinPiece(run, await finalizeNodeWorktree(w1, 'p1'))).status, 'collab');
    assert.equal((await joinPiece(run, await finalizeNodeWorktree(w2, 'p2'))).status, 'collab', 'merged with p1');
    const p3 = await joinPiece(run, await finalizeNodeWorktree(w3, 'p3'));
    assert.equal(p3.status, 'collab_conflict');
    assert.match(p3.error!, /src\/app\.txt/);
    const view = await readPathFor(run);
    assert.equal(read(path.join(view, 'src', 'app.txt')), 'a\nONE\nc\n');
    assert.ok(fs.existsSync(path.join(view, 'src', 'other.txt')));
  });

  test('one member’s changes can be taken back out, keeping later ones', async () => {
    const repo = makeRepo('collab-revert');
    const run = room(repo, 'rev');
    const a = await turn(run, 'a', (cwd) => fs.writeFileSync(path.join(cwd, 'src', 'a.txt'), 'A\n'));
    await turn(run, 'b', (cwd) => fs.writeFileSync(path.join(cwd, 'src', 'b.txt'), 'B\n'));
    assert.equal((await revertPiece(run, a, 'a')).status, 'reverted');
    const view = await readPathFor(run);
    assert.ok(!fs.existsSync(path.join(view, 'src', 'a.txt')));
    assert.ok(fs.existsSync(path.join(view, 'src', 'b.txt')));
  });

  test('uncommitted workspace changes and later direct writes come along; apply writes only the members’ part', async () => {
    const repo = makeRepo('collab-workspace');
    fs.writeFileSync(path.join(repo, 'src', 'app.txt'), 'a\nmine, not committed\nc\n');
    const run = room(repo, 'ws');
    let seenMine = '';
    await turn(run, 'a', (cwd) => {
      seenMine = read(path.join(cwd, 'src', 'app.txt'));
      fs.writeFileSync(path.join(cwd, 'src', 'new.txt'), 'from A\n');
    });
    assert.equal(seenMine, 'a\nmine, not committed\nc\n', 'members start from the workspace as it is');
    // an external agent writes straight into the workspace
    fs.writeFileSync(path.join(repo, 'src', 'external.txt'), 'from an external agent\n');
    let seenExternal = false;
    await turn(run, 'b', (cwd) => {
      seenExternal = fs.existsSync(path.join(cwd, 'src', 'external.txt'));
      fs.appendFileSync(path.join(cwd, 'src', 'new.txt'), 'from B\n');
    });
    assert.ok(seenExternal, 'the next member sees what was written into the workspace');
    assert.deepEqual(run.collab!.files, ['src/new.txt'], 'only the members’ part counts as the branch’s changes');

    const applied = await applyCollab(run);
    assert.equal(applied.status, 'applied');
    assert.equal(applied.conflicts, undefined);
    assert.equal(read(path.join(repo, 'src', 'new.txt')), 'from A\nfrom B\n');
    assert.equal(read(path.join(repo, 'src', 'app.txt')), 'a\nmine, not committed\nc\n', 'the user’s own change is intact');
    assert.equal(read(path.join(repo, 'src', 'external.txt')), 'from an external agent\n', 'not duplicated');
    assert.equal(git(repo, 'log', '--oneline').trim().split('\n').length, 1, 'nothing committed for the user');
    assert.equal(git(repo, 'branch', '--list', 'rinne/*').trim(), '', 'branch cleaned up');
    // a new piece starts a fresh branch from the new workspace
    const fresh = await ensureCollab(run);
    assert.equal(fresh!.status, 'active');
    assert.equal(fresh!.filesChanged, 0);
    await discardCollab(run);
  });

  test('not a git repo: no branch', async () => {
    const dir = path.join(path.dirname(makeRepo('collab-x')), 'not-a-repo');
    fs.mkdirSync(dir, { recursive: true });
    assert.equal(await ensureCollab(room(dir, 'nogit')), null);
  });
});
