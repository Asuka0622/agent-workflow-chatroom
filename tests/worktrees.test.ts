import { git, makeRepo, tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  createNodeWorktree,
  discardNodeWorktree,
  finalizeNodeWorktree,
  mergeNodeWorktree,
  worktreeDiff,
} from '../server/worktrees.js';

const read = (p: string) => fs.readFileSync(p, 'utf8').replace(/\r/g, '');

describe('per-node git worktrees', () => {
  test('parallel nodes edit in isolation; the repo changes only on merge', async () => {
    const repo = makeRepo('wt-parallel');
    const sub = path.join(repo, 'src');
    const a = await createNodeWorktree(sub, 'run1', 'dev_a');
    const b = await createNodeWorktree(sub, 'run1', 'dev_b');
    assert.ok(a.cwd.endsWith(path.join('dev_a', 'src')), 'agent runs in the same sub-folder of its worktree');

    fs.writeFileSync(path.join(a.cwd, 'app.txt'), 'a\nfrom A\nc\n');
    fs.writeFileSync(path.join(b.cwd, 'new.txt'), 'hello\n');
    const a2 = await finalizeNodeWorktree(a, 'dev a');
    const b2 = await finalizeNodeWorktree(b, 'dev b');

    assert.equal(a2.status, 'ready');
    assert.deepEqual(a2.files, ['src/app.txt']);
    assert.deepEqual([a2.insertions, a2.deletions], [1, 1]);
    assert.deepEqual(b2.files, ['src/new.txt']);
    assert.equal(read(path.join(sub, 'app.txt')), 'a\nb\nc\n', 'repo untouched before merge');
    assert.match(await worktreeDiff(a2), /\+from A/);

    assert.equal((await mergeNodeWorktree(a2)).status, 'merged');
    assert.equal((await mergeNodeWorktree(b2)).status, 'merged');
    assert.equal(read(path.join(sub, 'app.txt')), 'a\nfrom A\nc\n');
    assert.ok(fs.existsSync(path.join(sub, 'new.txt')));
    assert.ok(!fs.existsSync(a.path), 'merged worktree is removed');
    assert.doesNotMatch(git(repo, 'branch'), /rinne\//, 'merged branches are cleaned up');
  });

  test('a conflicting merge is rolled back and reports the file', async () => {
    const repo = makeRepo('wt-conflict');
    const x = await createNodeWorktree(repo, 'run2', 'dev_x');
    const y = await createNodeWorktree(repo, 'run2', 'dev_y');
    fs.writeFileSync(path.join(x.cwd, 'src', 'app.txt'), 'a\nX\nc\n');
    fs.writeFileSync(path.join(y.cwd, 'src', 'app.txt'), 'a\nY\nc\n');
    const x2 = await finalizeNodeWorktree(x, 'x');
    const y2 = await finalizeNodeWorktree(y, 'y');

    assert.equal((await mergeNodeWorktree(x2)).status, 'merged');
    const ym = await mergeNodeWorktree(y2);
    assert.equal(ym.status, 'conflict');
    assert.match(ym.error || '', /CONFLICT.*src\/app\.txt/);
    assert.equal(read(path.join(repo, 'src', 'app.txt')), 'a\nX\nc\n', 'repo keeps the merged X version');
    assert.equal(git(repo, 'status', '--porcelain').trim(), '', 'no half-finished merge left behind');
    assert.ok(!fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD')));
    assert.ok(fs.existsSync(y.path), 'the conflicting worktree stays for manual handling');

    assert.equal((await discardNodeWorktree(ym)).status, 'discarded');
    assert.ok(!fs.existsSync(y.path));
  });

  test('no edits → empty; rerun of the same node starts fresh', async () => {
    const repo = makeRepo('wt-empty');
    const d = await createNodeWorktree(repo, 'run3', 'dev_d');
    fs.writeFileSync(path.join(d.cwd, 'stale.txt'), 'old attempt\n');
    const again = await createNodeWorktree(repo, 'run3', 'dev_d');
    assert.ok(!fs.existsSync(path.join(again.cwd, 'stale.txt')), 'a rerun gets a clean worktree');
    assert.equal((await finalizeNodeWorktree(again, 'noop')).status, 'empty');
    await discardNodeWorktree(again);
  });

  test('a folder that is not a git repo is refused', async () => {
    const plain = path.join(tmpRoot, 'not-a-repo');
    fs.mkdirSync(plain, { recursive: true });
    await assert.rejects(createNodeWorktree(plain, 'r', 'n'), /不是 git 仓库/);
  });
});
