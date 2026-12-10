import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { errorStatus, HttpError, publicErrorMessage, safeMessage } from '../server/httpErrors.js';

describe('errors shown to callers never leak internals', () => {
  test('HttpError keeps its own message and status', () => {
    const err = new HttpError('字段 repoPath 必须是字符串', 400);
    assert.equal(publicErrorMessage(err), '字段 repoPath 必须是字符串');
    assert.equal(errorStatus(err), 400);
    assert.equal(errorStatus(new HttpError('没有权限', 403)), 403);
    assert.equal(errorStatus(new HttpError('不存在', 404)), 404);
  });

  test('programming errors are reported as bad input, not as their raw text', () => {
    const typeError = new TypeError('payload.repoPath?.trim is not a function');
    assert.equal(publicErrorMessage(typeError), '请求参数类型不正确');
    assert.equal(errorStatus(typeError), 400);
    assert.equal(publicErrorMessage(new ReferenceError('x is not defined')), '请求参数类型不正确');
    assert.equal(publicErrorMessage(new RangeError('Invalid array length')), '请求参数类型不正确');
  });

  test('malformed JSON and oversized bodies get their own message and status', () => {
    const syntax = Object.assign(new SyntaxError('Unexpected token } in JSON at position 5'), { status: 400 });
    assert.equal(publicErrorMessage(syntax), '请求体不是合法的 JSON');
    assert.equal(errorStatus(syntax), 400);
    const tooLarge = Object.assign(new Error('request entity too large'), { status: 413 });
    assert.equal(publicErrorMessage(tooLarge), '请求体超过大小限制');
    assert.equal(errorStatus(tooLarge), 413);
  });

  test('business errors keep their message and the fallback status', () => {
    assert.equal(publicErrorMessage(new Error('运行记录不存在')), '运行记录不存在');
    assert.equal(errorStatus(new Error('运行记录不存在')), 400);
    assert.equal(errorStatus(new Error('boom'), 500), 500);
    assert.equal(publicErrorMessage('plain string'), 'plain string');
  });

  test('a 403 from the workspace guard stays 403', () => {
    const forbidden = Object.assign(new Error('不在已授权的工作区内'), { status: 403 });
    assert.equal(errorStatus(forbidden), 403);
    assert.equal(publicErrorMessage(forbidden), '不在已授权的工作区内');
  });

  test('internal text hiding inside a successful body is replaced', () => {
    assert.equal(safeMessage("Cannot read properties of undefined (reading 'trim')"), '请求参数类型不正确');
    assert.equal(safeMessage('payload.repoPath?.trim is not a function'), '请求参数类型不正确');
    assert.equal(safeMessage('at Object.<anonymous> (C:\\app\\server\\index.js:12:3)'), '请求参数类型不正确');
    assert.equal(safeMessage('能用：2 秒后回复「你好」'), '能用：2 秒后回复「你好」');
    assert.equal(safeMessage(undefined), '');
  });
});
