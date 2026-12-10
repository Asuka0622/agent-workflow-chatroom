import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { deleteRun, getRunDir, getUploadsDir, isSafeRunId, loadRun } from '../server/store.js';

const EVIL = ['../../qa-escape', '..\\..\\qa-escape', '..%2F..%2Fqa-escape', 'a/b', 'C:\\Windows', 'room_ok/../..', ''];

describe('run ids cannot escape the runs folder', () => {
  test('only plain ids are accepted', () => {
    assert.ok(isSafeRunId('room_mxha7k6p_cbcc'));
    assert.ok(isSafeRunId('room-1'));
    for (const id of EVIL) assert.equal(isSafeRunId(id), false, id);
  });

  test('getRunDir / getUploadsDir refuse an unsafe id and create nothing', () => {
    for (const id of EVIL) {
      assert.throws(() => getRunDir(id), /非法的运行 ID/, id);
      assert.throws(() => getUploadsDir(id), /非法的运行 ID/, id);
    }
    assert.equal(fs.existsSync(path.join(tmpRoot, 'qa-escape')), false);
    assert.equal(fs.existsSync(path.join(tmpRoot, 'data', 'qa-escape')), false);
  });

  test('loadRun and deleteRun answer harmlessly for an unsafe id', () => {
    for (const id of EVIL) {
      assert.equal(loadRun(id), null, id);
      assert.equal(deleteRun(id), false, id);
    }
  });

  test('a normal id still works', () => {
    const dir = getUploadsDir('room_ok');
    assert.ok(dir.endsWith(path.join('runs', 'room_ok', 'uploads')));
    assert.ok(fs.existsSync(dir));
  });

  test('deleteRun never removes anything outside the runs folder', () => {
    const victim = path.join(tmpRoot, 'victim');
    fs.mkdirSync(victim, { recursive: true });
    fs.writeFileSync(path.join(victim, 'keep.txt'), 'keep');
    assert.equal(deleteRun('../victim'), false);
    assert.equal(fs.existsSync(path.join(victim, 'keep.txt')), true);
    fs.rmSync(victim, { recursive: true, force: true });
  });
});
