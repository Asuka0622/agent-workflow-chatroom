import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { assertExistingWorkspaceDir, InvalidWorkspaceError } from '../server/workspaceRoots.js';

describe('a room can only be opened in a folder that already exists', () => {
  test('an existing folder is returned as an absolute path', () => {
    assert.equal(assertExistingWorkspaceDir(tmpRoot), path.resolve(tmpRoot));
    assert.equal(assertExistingWorkspaceDir('.'), path.resolve('.'));
    assert.equal(assertExistingWorkspaceDir(`  ${tmpRoot}  `), path.resolve(tmpRoot));
  });

  test('a folder that does not exist is refused', () => {
    const missing = path.join(tmpRoot, 'no-such-folder');
    assert.throws(() => assertExistingWorkspaceDir(missing), InvalidWorkspaceError);
    assert.throws(() => assertExistingWorkspaceDir(missing), /工作区目录不存在/);
  });

  test('a file is refused', () => {
    const file = path.join(tmpRoot, 'workspace-dir-file.txt');
    fs.writeFileSync(file, 'x');
    assert.throws(() => assertExistingWorkspaceDir(file), InvalidWorkspaceError);
    assert.throws(() => assertExistingWorkspaceDir(file), /不是目录/);
  });

  test('an empty path is refused', () => {
    assert.throws(() => assertExistingWorkspaceDir('   '), /不能为空/);
  });

  test('the error carries a 400 status so the route answers 400 instead of 500', () => {
    try {
      assertExistingWorkspaceDir(path.join(tmpRoot, 'nope'));
      assert.fail('should have thrown');
    } catch (err) {
      assert.equal((err as { status?: number }).status, 400);
    }
  });
});
