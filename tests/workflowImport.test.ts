import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { applyMemberMap, guessMember, memberRefs, parseWorkflowImport } from '../shared/workflowImport.js';

const wf = (nodes: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ name: '评审流', nodes, edges: [], ...extra });
const input = { id: 'req', title: '需求', lane: 'human', kind: 'human_input', providerId: 'human', dependsOn: [], position: { x: 0, y: 0 } };
const llm = (id: string, providerId: string, deps = ['req']) => ({ id, title: id, kind: 'llm', providerId, dependsOn: deps });

describe('workflow import', () => {
  test('broken JSON says where', () => {
    const r = parseWorkflowImport('{\n  "nodes": [ oops ]\n}');
    assert.equal(r.ok, false);
    assert.match((r as { error: string }).error, /不是有效的 JSON：第 2 行/);
  });

  test('not a workflow / empty / unknown kind / duplicate id are explained', () => {
    assert.match((parseWorkflowImport('{"a":1}') as { error: string }).error, /没有 nodes/);
    assert.match((parseWorkflowImport(wf([])) as { error: string }).error, /没有任何节点/);
    assert.match((parseWorkflowImport(wf([{ id: 'x', kind: 'agent' }])) as { error: string }).error, /类型「agent」本应用不认识/);
    assert.match((parseWorkflowImport(wf([input, input])) as { error: string }).error, /id「req」重复/);
    assert.match((parseWorkflowImport('   ') as { error: string }).error, /内容是空的/);
  });

  test('a code fence from a chat, a template wrapper and missing fields are fine', () => {
    const fenced = '```json\n' + JSON.stringify({ workflow: { name: '包了一层', nodes: [input, llm('a', 'gpt-5')] } }) + '\n```';
    const r = parseWorkflowImport(fenced);
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.workflow.name, '包了一层');
    assert.ok(r.workflow.id.startsWith('wf_imp_'));
    const a = r.workflow.nodes[1];
    assert.equal(a.lane, 'claude');
    assert.ok(Number.isFinite(a.position.x), 'missing position gets a layout');
    assert.deepEqual(r.warnings, []);
  });

  test('one JSON block inside a pasted AI reply is accepted without guessing between multiple blocks', () => {
    const content = wf([input, { id: 'draft', name: '起草节点', type: 'llm', dependsOn: ['req'] }]);
    const block = '```JSON\r\n' + content + '\r\n```';
    const result = parseWorkflowImport('这是给你生成的工作流：\r\n\r\n' + block + '\r\n\r\n导入后选择成员。');
    assert.ok(result.ok);
    assert.equal(result.workflow.nodes[1].title, '起草节点');
    assert.equal(result.workflow.nodes[1].kind, 'llm');
    const ambiguous = parseWorkflowImport(block + '\r\n\r\n或者使用：\r\n' + block);
    assert.equal(ambiguous.ok, false);
    if (!ambiguous.ok) assert.match(ambiguous.error, /多段 JSON/);
  });

  test('edge-only imports keep execution order and preserve conditional handles', () => {
    const result = parseWorkflowImport(wf([
      input,
      { id: 'branch', kind: 'condition' },
      { id: 'draft', kind: 'llm', providerId: 'doubao' },
    ], {
      edges: [
        { source: 'req', target: 'branch' },
        { id: 'accepted', source: 'branch', target: 'draft', sourceHandle: 'true', label: '继续' },
        { source: 'missing', target: 'draft' },
      ],
    }));
    assert.ok(result.ok);
    assert.deepEqual(result.workflow.nodes.map((node) => node.dependsOn), [[], ['req'], ['branch']]);
    assert.equal(result.workflow.edges.length, 2);
    assert.ok(result.workflow.edges[0].id);
    assert.equal(result.workflow.edges[1].id, 'accepted');
    assert.equal(result.workflow.edges[1].sourceHandle, 'true');
    assert.equal(result.workflow.edges[1].label, '继续');
    assert.ok(result.warnings.some((entry) => /补齐 2 条执行依赖/.test(entry)));
  });

  test('adding execution dependencies from edges still rejects cycles', () => {
    const result = parseWorkflowImport(wf([input, llm('draft', '', ['req'])], {
      edges: [{ source: 'draft', target: 'req' }],
    }));
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, /循环/);
  });

  test('malformed reviewer and fallback references do not break the import preview', () => {
    const result = parseWorkflowImport(wf([
      input,
      { ...llm('review', ' doubao '), kind: 'review_loop', fixProviderId: { name: 'tester' }, fallbackProviderId: 17 },
    ]));
    assert.ok(result.ok);
    assert.deepEqual(memberRefs(result.workflow), [{ id: 'doubao', nodes: ['review'] }]);
    assert.equal(result.workflow.nodes[1].fixProviderId, undefined);
    assert.equal(result.workflow.nodes[1].fallbackProviderId, undefined);
    assert.ok(result.warnings.some((entry) => entry.includes('fixProviderId')));
  });

  test('wrapped templates must contain a node array', () => {
    for (const data of [{ workflow: { nodes: {} } }, { templates: [{ workflow: { name: 'Missing nodes' } }] }]) {
      const result = parseWorkflowImport(JSON.stringify(data));
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error, /没有 nodes/);
    }
  });

  test('cyclic and self-referencing dependency lists cannot be imported', () => {
    for (const nodes of [[llm('a', '', ['b']), llm('b', '', ['a'])], [llm('a', '', ['a'])]]) {
      const result = parseWorkflowImport(wf([input, ...nodes]));
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error, /循环/);
    }
  });

  test('links to missing nodes are dropped with a warning; no input node is flagged', () => {
    const r = parseWorkflowImport(wf([llm('a', '', ['ghost'])]));
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.deepEqual(r.workflow.nodes[0].dependsOn, []);
    assert.equal(r.warnings.length, 2);
  });

  test('members: refs found, guessed against mine, and mapped', () => {
    const r = parseWorkflowImport(
      wf([input, llm('a', 'claude-sonnet'), llm('b', 'kimi-k3'), { ...llm('c', 'gpt-5'), fallbackProviderId: 'claude-sonnet' }]),
    );
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.deepEqual(
      memberRefs(r.workflow).map((x) => [x.id, x.nodes.length]),
      [['claude-sonnet', 2], ['kimi-k3', 1], ['gpt-5', 1]],
    );
    const mine = [
      { id: 'claude', shortName: 'Claude Opus 5.5' },
      { id: 'claude-x', shortName: 'Claude Sonnet 5.5' },
      { id: 'codex', shortName: 'Codex', name: 'GPT Codex' },
    ];
    assert.equal(guessMember('claude', mine), 'claude', 'same id');
    assert.equal(guessMember('claude-sonnet', mine), 'claude-x', 'name match');
    assert.equal(guessMember('kimi-k3', mine), '', 'no match → auto');
    assert.equal(guessMember('gpt-5', mine), 'codex', 'same family');
    const mapped = applyMemberMap(r.workflow, { 'claude-sonnet': 'claude-x', 'kimi-k3': '', 'gpt-5': 'codex' });
    assert.deepEqual(
      mapped.nodes.map((n) => [n.providerId, n.fallbackProviderId]),
      [['human', undefined], ['claude-x', undefined], ['', undefined], ['codex', 'claude-x']],
    );
  });
});
