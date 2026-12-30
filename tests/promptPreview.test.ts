import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPrompt } from '../src/promptPreview';
import type { WorkflowNodeConfig, WorkflowRun } from '../shared/types';

const a = { id: 'a', title: '方案' } as WorkflowNodeConfig;
const b = { id: 'b', kind: 'llm', dependsOn: ['a'] } as WorkflowNodeConfig;
const run = { requirement: '写测试', nodes: {
  a: { output: '正文\n## 交接摘要\n结论' }, b: { humanFeedback: '补充' },
} } as unknown as WorkflowRun;

test('preview applies feedback blocks, input mode and explicit references', () => {
  const result = previewPrompt('{{requirement}}{{#humanFeedback}} / {{humanFeedback}}{{/humanFeedback}} {{previousOutput}} {{full.a}}', { ...b, inputMode: 'none' }, [a,b], run);
  assert.equal(result.text, '写测试 / 补充 （本节点设置为不接收前序产出） 正文\n## 交接摘要\n结论');
  assert.deepEqual(result.absent, []);
});
test('preview uses defaults, upstream titles, and summary mode', () => {
  assert.match(previewPrompt('', b, [a,b], run).text, /写测试.*### 方案\n正文/s);
  const result = previewPrompt('{{previousOutput}}', { ...b, inputMode: 'summary' }, [a,b], run);
  assert.match(result.text, /结论/);
  assert.doesNotMatch(result.text, /正文/);
});
test('absent outputs and runtime inputs are visible without guessing values', () => {
  const result = previewPrompt('{{repoContext}} {{previousOutput}} {{full.unknown}}', b, [a,b], null);
  assert.deepEqual(result.absent, ['方案', 'unknown']);
  assert.match(result.text, /运行时填入/);
});
