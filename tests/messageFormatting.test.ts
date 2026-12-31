import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateInlineTokens, formatCompactTokens, formatTokenTooltip } from '../src/messageFormatting.js';

test('reply and member summaries use the same compact token thresholds', () => {
  for (const [count, display] of [[NaN, '0'], [-1, '0'], [9999, '9,999'], [10000, '10.0k'], [1000000, '1.00M']] as const) {
    assert.equal(formatCompactTokens(count), display);
  }
});

test('the content-only token estimate ignores surrounding space and counts mixed text', () => {
  assert.equal(estimateInlineTokens('  '), 0);
  assert.equal(estimateInlineTokens('a'), 1);
  assert.equal(estimateInlineTokens(' 你好world '), 3);
});

test('tooltip distinguishes a reported API cost from a local estimate', () => {
  const usage = { inputTokens: 400, outputTokens: 800, totalTokens: 1200 };
  const api = formatTokenTooltip({ ...usage, source: 'api', costUsd: 0.0025 });
  assert.match(api, /1,200 tokens/);
  assert.match(api, /\$0\.0025/);
  assert.match(api, /官方 API/);
  const estimate = formatTokenTooltip({ ...usage, source: 'estimated', estimated: true });
  assert.match(estimate, /~1,200/);
  assert.doesNotMatch(estimate, /本次计费/);
});
