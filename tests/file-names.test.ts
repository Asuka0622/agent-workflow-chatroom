import './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { assertSafeFileName, assertSafePathSegments } from '../server/fileNames.js';

const isWindows = process.platform === 'win32';

describe('names that reach the filesystem cannot become something else on disk', () => {
  test('ordinary names are accepted', () => {
    for (const name of ['report.md', 'a b.txt', '方案.md', 'v1.2-final.json', '接口规范 v2.md']) {
      assert.doesNotThrow(() => assertSafeFileName(name), name);
    }
  });

  test('a colon is refused: on NTFS it would write a stream on "bad" instead of a file', () => {
    assert.throws(() => assertSafeFileName('bad:name.txt'), /非法字符/);
    assert.throws(() => assertSafeFileName('a:b'), /非法字符/);
  });

  test('the other characters Windows refuses are refused too', () => {
    for (const name of ['a<b', 'a>b', 'a"b', 'a|b', 'a?b', 'a*b', 'a\u0007b']) {
      assert.throws(() => assertSafeFileName(name), /非法字符/, name);
    }
  });

  test('empty and oversized names are refused', () => {
    assert.throws(() => assertSafeFileName(''), /不能为空/);
    assert.throws(() => assertSafeFileName('   '), /不能为空/);
    assert.throws(() => assertSafeFileName('x'.repeat(256)), /过长/);
    assert.doesNotThrow(() => assertSafeFileName('x'.repeat(255)));
  });

  test('trailing dots, trailing spaces and device names are refused on Windows', { skip: !isWindows }, () => {
    assert.throws(() => assertSafeFileName('name.'), /不能以点或空格结尾/);
    assert.throws(() => assertSafeFileName('name '), /不能以点或空格结尾/);
    for (const name of ['CON', 'con', 'con.txt', 'PRN', 'AUX', 'NUL', 'COM1', 'LPT9']) {
      assert.throws(() => assertSafeFileName(name), /保留设备名/, name);
    }
    assert.doesNotThrow(() => assertSafeFileName('console.md'));
  });

  test('every segment of a path is checked, a drive letter and . / .. are not', () => {
    assert.doesNotThrow(() => assertSafePathSegments('C:\\work\\docs\\a.txt'));
    assert.doesNotThrow(() => assertSafePathSegments('docs/../a.txt'));
    assert.doesNotThrow(() => assertSafePathSegments('./a.txt'));
    assert.throws(() => assertSafePathSegments('docs/bad:name.txt'), /非法字符/);
    assert.throws(() => assertSafePathSegments('docs\\a?.txt'), /非法字符/);
    assert.throws(() => assertSafePathSegments('   '), /不能为空/);
  });

  test('the refusal is a 400 so the route answers 400 instead of 500', () => {
    try {
      assertSafeFileName('bad:name');
      assert.fail('should have thrown');
    } catch (err) {
      assert.equal((err as { status?: number }).status, 400);
    }
  });
});
