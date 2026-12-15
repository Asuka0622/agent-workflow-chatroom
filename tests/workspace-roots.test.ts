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

// Use native absolute paths so foreign drive paths are not parsed relative to the app.
const OUTSIDE = [
  path.resolve(process.cwd(), '..', 'rinne-qa-outside-app'),
  path.resolve(tmpRoot, '..', 'rinne-qa-outside-data'),
];

describe('workspace paths are limited to authorized roots', () => {
  test('isWithinRoot only accepts the root itself and its children', () => {
    const root = path.resolve('C:\\qa-root');
    assert.equal(isWithinRoot(root, root), true);
    assert.equal(isWithinRoot(root, path.join(root, 'src', 'a.ts')), true);
    assert.equal(isWithinRoot(root, path.join(root, '..', 'other')), false);
    assert.equal(isWithinRoot(root, path.resolve('C:\\Windows\\win.ini')), false);
    assert.equal(isWithinRoot(root, path.join(root, '..', '..', 'Windows')), false);
  });

  test('the app folder, the data folder and the bridge folder are authorized', () => {
    const roots = authorizedRoots();
    assert.ok(roots.includes(path.resolve(process.cwd())));
    assert.ok(roots.includes(path.resolve(process.env.AGENT_WORKFLOW_DATA_DIR || 'data')));
    assert.ok(roots.includes(path.resolve(agentHub.getBridgeRootDir())));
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
