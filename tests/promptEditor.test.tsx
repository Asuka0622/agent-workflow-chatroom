import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { PromptEditor, insertVariable } from '../src/components/PromptEditor';
import type { WorkflowNodeConfig } from '../shared/types';

test('insert at the caret without adding a newline or changing surrounding text', () => {
  assert.deepEqual(insertVariable('前文后文', 2, 2, '{{x}}'), { text: '前文{{x}}后文', caret: 7 });
});
test('selection after emoji uses DOM offsets and replaces just the selected lines', () => {
  const token = '{{summary.n1}}';
  assert.deepEqual(insertVariable('📝旧\n文。', 2, 5, token), { text: '📝' + token + '。', caret: 2 + token.length });
});
test('both views render the draft and only valid upstream references', () => {
  const node = { id: 'c', title: '汇总', dependsOn: ['a','b','missing'] } as WorkflowNodeConfig;
  const nodes = [{id:'a', kind:'human_input'}, {id:'b', kind:'llm', title:'方案'}] as WorkflowNodeConfig[];
  const html = renderToStaticMarkup(<PromptEditor node={node} nodes={nodes} value="草稿📝"
    dirty busy={false} onChange={() => {}} onSave={async () => {}}/>);
  for (const text of ['草稿📝','3 字符','{{summary.b}}','{{full.b}}','{{requirement}}','{{previousOutput}}','{{repoContext}}']) {
    assert.equal(html.split(text).length - 1, 2, text);
  }
  assert.doesNotMatch(html, /summary\.(a|missing)/);
  assert.match(html, /<dialog /);
});