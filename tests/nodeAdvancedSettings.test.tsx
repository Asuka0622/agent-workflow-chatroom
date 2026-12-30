import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import type { WorkflowNodeConfig, ProviderConfig } from '../shared/types';
import { NodeAdvancedSettings } from '../src/components/NodeAdvancedSettings';

function render(overrides: Partial<WorkflowNodeConfig>) {
  const node = { id: 'b', kind: 'llm', dependsOn: ['a'], ...overrides } as WorkflowNodeConfig;
  return renderToStaticMarkup(<NodeAdvancedSettings selectedNode={node}
    nodes={[{ id: 'a', title: '方案' } as WorkflowNodeConfig, node]}
    providers={[{id: 'fallback', shortName: '备用 A'} as ProviderConfig]}
    onSaveNode={async () => { throw Error('unexpected save'); }}
    handleRemoveDependency={async () => { throw Error('unexpected unlink'); }}/>);
}
test('collapsed groups show non-default values and keep controls mounted', () => {
  const html = render({ retries: 0, fallbackProviderId: 'fallback', inputMode: 'none', codeEdits: true, downgradeModel: 'mini' });
  assert.equal(html.match(/<details/g)?.length, 3);
  assert.doesNotMatch(html, /<details[^>]* open/);
  for (const text of ['1 个节点 · 不传递', '不重试 · 已设降级 · 备用 A', '允许独立修改', 'value="mini"', 'list="cc-models-b"', '断开与方案的连接']) {
    assert.ok(html.includes(text), text);
  }
});
test('model defaults reflect retry and input controls', () => {
  const html = render({ dependsOn: [] });
  for (const text of ['0 个节点 · 自动', '重试 1 次', '未启用']) assert.ok(html.includes(text));
});
test('non-model nodes only show existing dependencies', () => {
  assert.equal(render({kind:'delay', dependsOn:[]}), '');
  const html = render({kind:'condition'});
  assert.equal(html.match(/<details/g)?.length, 1);
  assert.doesNotMatch(html, /重试|代码工作区|前序产出传递方式/);
});