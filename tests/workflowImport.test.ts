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
