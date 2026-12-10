import './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { assertWorkflow } from '../server/workflowSchema.js';

const node = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: id,
  kind: 'llm',
  lane: 'claude',
  dependsOn: [] as unknown[],
  position: { x: 0, y: 0 },
  ...extra,
});
const wf = (nodes: unknown, edges?: unknown) => ({ id: 'w1', name: 'demo', nodes, ...(edges === undefined ? {} : { edges }) });

function status(fn: () => unknown): number {
  try {
    fn();
  } catch (err) {
    return (err as { status?: number }).status ?? 0;
  }
  assert.fail('should have thrown');
}

describe('a workflow coming from the page or a model is checked before it is stored', () => {
  test('a normal workflow passes and comes back unchanged', () => {
    const out = assertWorkflow(wf([node('a'), node('b', { dependsOn: ['a'] })], [{ id: 'e1', source: 'a', target: 'b' }])) as {
      nodes: unknown[];
      edges?: unknown[];
    };
    assert.equal(out.nodes.length, 2);
    assert.equal(out.edges?.length, 1);
  });

  test('anything that is not an object with a node list is refused', () => {
    assert.throws(() => assertWorkflow(null), /工作流必须是 JSON 对象/);
    assert.throws(() => assertWorkflow('{}'), /工作流必须是 JSON 对象/);
    assert.throws(() => assertWorkflow(wf([])), /至少需要一个阶段节点/);
    assert.throws(() => assertWorkflow(wf('nope')), /至少需要一个阶段节点/);
  });

  test('the size is capped so one request cannot fill the store', () => {
    const many = Array.from({ length: 201 }, (_, i) => node(`n${i}`));
    assert.throws(() => assertWorkflow(wf(many)), /节点不能超过 200 个/);
    const edges = Array.from({ length: 501 }, (_, i) => ({ id: `e${i}`, source: 'n0', target: 'n0' }));
    assert.throws(() => assertWorkflow(wf([node('n0')], edges)), /连线不能超过 500 条/);
  });

  test('node ids must be unique and usable as file names', () => {
    assert.throws(() => assertWorkflow(wf([node('a'), node('a')])), /节点 id 重复/);
    assert.throws(() => assertWorkflow(wf([node('')])), /缺少 id/);
    // the id becomes <id>.md on disk, and "bad:name" is an alternate data stream on Windows
    assert.throws(() => assertWorkflow(wf([node('bad:name')])), /非法字符/);
  });

  test('kind, lane and the typed fields are checked', () => {
    assert.throws(() => assertWorkflow(wf([node('a', { kind: 'rm -rf' })])), /kind 不受支持/);
    assert.throws(() => assertWorkflow(wf([node('a', { lane: 'root' })])), /lane 不受支持/);
    assert.throws(() => assertWorkflow(wf([node('a', { dependsOn: 'b' })])), /dependsOn 必须是字符串数组/);
    assert.throws(() => assertWorkflow(wf([node('a', { dependsOn: [1] })])), /dependsOn 必须是字符串数组/);
    assert.throws(() => assertWorkflow(wf([node('a', { maxRounds: -1 })])), /必须是非负数字/);
    assert.throws(() => assertWorkflow(wf([node('a', { delaySeconds: Number.NaN })])), /必须是非负数字/);
    assert.throws(() => assertWorkflow(wf([node('a', { position: { x: '0', y: 0 } })])), /position 必须是/);
    assert.throws(() => assertWorkflow(wf([node('a', { title: 42 })])), /title 必须是字符串/);
  });

  test('a node that is not an object is refused with its position in the list', () => {
    assert.throws(() => assertWorkflow(wf([node('a'), 'oops'])), /第 2 个节点不是对象/);
  });

  test('edges must point at nodes that exist', () => {
    assert.throws(() => assertWorkflow(wf([node('a')], [{ id: 'e1', source: 'a', target: 'ghost' }])), /不存在的终点节点：ghost/);
    assert.throws(() => assertWorkflow(wf([node('a')], [{ id: 'e1', source: 'ghost', target: 'a' }])), /不存在的起点节点：ghost/);
    assert.throws(() => assertWorkflow(wf([node('a')], [{ source: 'a' }])), /缺少 source \/ target/);
  });

  test('the top level fields keep their types', () => {
    assert.throws(() => assertWorkflow({ nodes: [node('a')], name: 7 }), /name 必须是字符串/);
    assert.throws(() => assertWorkflow({ nodes: [node('a')], edges: 'x' }), /edges 必须是数组/);
    assert.throws(() => assertWorkflow({ nodes: [node('a')], maxParallelModels: -2 }), /maxParallelModels 必须是非负数字/);
  });

  test('the refusal is a 400, not a 500 from inside the scheduler', () => {
    assert.equal(status(() => assertWorkflow(wf([]))), 400);
    assert.equal(status(() => assertWorkflow(wf([node('a', { kind: 'nope' })]))), 400);
  });
});
