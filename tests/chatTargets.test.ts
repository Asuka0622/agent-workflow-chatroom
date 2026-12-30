import test from 'node:test';
import assert from 'node:assert/strict';
import { chatTargets, directOnlyId as desktop } from '../src/chatTargets.js';

test('desktop is never inferred from previous replies or stale selections', () => {
  assert.deepEqual(chatTargets([], [], [desktop]), []);
  assert.deepEqual(chatTargets([], [], [desktop, 'web']), ['web']);
  assert.deepEqual(chatTargets([], [desktop], ['web']), []);
  assert.deepEqual(chatTargets([], ['cli', desktop], ['web']), ['cli']);
});

test('direct mentions take precedence and preserve speaking order', () => {
  assert.deepEqual(chatTargets(['web', desktop], ['cli']), ['web', desktop]);
  assert.deepEqual(chatTargets(['web'], [desktop]), ['web']);
});
