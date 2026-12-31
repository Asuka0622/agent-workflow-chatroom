import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { agentHub } from '../server/agentHub.js';
import {
  assertAuthorizedPath,
  authorizedRoots,
  ForbiddenPathError,
  isWithinRoot,
} from '../server/workspaceRoots.js';

const outsideName = `rinne-outside-${path.basename(tmpRoot)}`;
const OUTSIDE = [
  // Use the host's absolute path syntax and do not depend on real system files.
  path.join(path.parse(process.cwd()).root, outsideName, 'outside.txt'),
  `${process.cwd()}${path.sep}..${path.sep}${outsideName}${path.sep}outside.txt`,
];

describe('workspace paths are limited to authorized roots', () => {
  test('isWithinRoot only accepts the root itself and its children', () => {
    const root = path.join(tmpRoot, 'qa-root');
    assert.equal(isWithinRoot(root, root), true);
    assert.equal(isWithinRoot(root, path.join(root, 'src', 'a.ts')), true);
    assert.equal(isWithinRoot(root, path.join(root, '..', 'other')), false);
    assert.equal(isWithinRoot(root, path.join(tmpRoot, 'qa-root-other', 'outside.txt')), false);
    assert.equal(isWithinRoot(root, OUTSIDE[0]), false);
  });

  test('the app folder, the data folder and the bridge folder are authorized', () => {
    const roots = authorizedRoots();
    assert.ok(roots.includes(path.resolve(process.cwd())));
    assert.ok(roots.includes(path.join(tmpRoot, 'data')));
    assert.equal(agentHub.getBridgeRootDir(), path.join(tmpRoot, 'bridge'));
    assert.ok(roots.includes(path.join(tmpRoot, 'bridge')));
  });

  test('paths outside every authorized root are refused', () => {
    for (const p of OUTSIDE) {
      assert.throws(() => assertAuthorizedPath(p), ForbiddenPathError, p);
    }
  });

  test('a path inside an authorized root is returned as an absolute path', () => {
    const inside = path.join(process.cwd(), 'package.json');
    assert.equal(assertAuthorizedPath(inside), path.resolve(inside));
  });

  test('RINNE_ALLOWED_ROOTS opens an extra folder', () => {
    const extra = path.join(tmpRoot, 'extra-root');
    process.env.RINNE_ALLOWED_ROOTS = extra;
    try {
      assert.equal(assertAuthorizedPath(path.join(extra, 'x.txt')), path.resolve(extra, 'x.txt'));
    } finally {
      delete process.env.RINNE_ALLOWED_ROOTS;
    }
    assert.throws(() => assertAuthorizedPath(path.join(extra, 'x.txt')), ForbiddenPathError);
  });

  after(() => {
    delete process.env.RINNE_ALLOWED_ROOTS;
  });
});
