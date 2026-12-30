import test from 'node:test';
import assert from 'node:assert/strict';
import { refineSuggestions } from '../src/promptQuality';

test('drafting does not imply delivery or a made-up date', () => {
  const { checks, accepted } = refineSuggestions('写一封100字以内的会议延期通知，不要编造日期',
    '1. 发送会议延期通知。\n2. 本周五下午3点开会。\n3. 简要说明重新安排的沟通方式。');
  assert.equal(checks.length, 2);
  assert.deepEqual(accepted, ['简要说明重新安排的沟通方式。']);
});
test('remove repetitive output, mentions, scope expansion and duplicate lines', () => {
  const { accepted } = refineSuggestions('只分析桌面布局，不写代码',
    '1. 修改侧栏代码。\n@成员 请确认\n错位、错位、错位、错位\n指出被遮挡的控件。\n指出被遮挡的控件！');
  assert.deepEqual(accepted, ['指出被遮挡的控件。']);
});
test('keep a report anchored to its requested time period', () => {
  const result = refineSuggestions('帮我整理一份上周的销售数据分析报告', '1. 统计本周的数据。\n2. 分产品统计销量。');
  assert.match(result.checks[0], /上周/);
  assert.deepEqual(result.accepted, ['分产品统计销量。']);
});
test('filter an echoed requirement and unrelated decoration changes', () => {
  const { checks, accepted } = refineSuggestions('桌面端避免横向滚动', '桌面端避免横向滚动，增加字体大小\n修改颜色和动画。');
  assert.equal(checks.length, 1);
  assert.deepEqual(accepted, []);
});
test('a short paraphrase without new details is not an extra instruction', () => {
  const result = refineSuggestions('只分析桌面窗口的布局问题，不写代码',
    '1. 选择桌面窗口布局问题。\n2. 检查缩放时工具栏是否遮挡正文。');
  assert.deepEqual(result.accepted, ['检查缩放时工具栏是否遮挡正文。']);
});
