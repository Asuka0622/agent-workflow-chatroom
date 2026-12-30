import assert from 'node:assert/strict';
import { test } from 'node:test';
import { routeState, nextSteps } from '../src/workflowRoutes.js';
import type { NodeStatus, WorkflowEdgeConfig, WorkflowRun } from '../shared/types.js';

const edge = (source: string, target: string): WorkflowEdgeConfig => ({ id: source + target, source, target });
function run(states: Record<string, NodeStatus>): Pick<WorkflowRun, 'status' | 'nodes'> {
  return { status: 'running', nodes: Object.fromEntries(Object.entries(states).map(([nodeId, status]) =>
    [nodeId, { nodeId, status, output: '', logs: [] }])) };
}

test('approval stops animation and identifies its direct successors', () => {
  const r = run({ a: 'completed', b: 'waiting_approval', c: 'idle', d: 'idle' });
  r.status = 'waiting_approval';
  assert.equal(routeState(r, edge('a','b')), 'approval');
  assert.deepEqual([...nextSteps(r, [edge('a','b'),edge('b','c'),edge('c','d')])], ['c']);
});
test('only a resolved matching branch can carry execution', () => {
  const r = run({ a: 'running', b: 'idle' });
  const yes = { ...edge('a','b'), sourceHandle: 'true' };
  assert.equal(routeState(r, yes), 'idle');
  r.nodes.a.status = 'completed';
  r.nodes.a.branchResult = 'false';
  for (const status of ['running','waiting_approval','completed','failed'] as const) {
    r.nodes.b.status = status;
    assert.equal(routeState(r, yes), 'inactive');
  }
  assert.equal(routeState(r, { ...yes, sourceHandle: 'false' }), 'failed');
});
test('merge waits for other pending dependencies and ignores skipped routes', () => {
  const r = run({ a:'running', b:'idle', c:'idle' });
  const edges = [edge('a','c'), edge('b','c')];
  assert.equal(nextSteps(r, edges).size, 0);
  r.nodes.b.status = 'skipped';
  assert.ok(nextSteps(r, edges).has('c'));
});
test('only running targets animate, abort turns motion off', () => {
  const r = run({ a:'completed', b:'running' });
  assert.equal(routeState(r, edge('a','b')), 'live');
  r.status = 'aborted';
  assert.equal(routeState(r, edge('a','b')), 'idle');
  r.nodes.b.status = 'completed';
  assert.equal(routeState(r, edge('a','b')), 'passed');
});

test('a parallel ordinary input cannot revive an untaken conditional target', () => {
  const r = run({ a: 'completed', b: 'waiting_approval', c: 'idle', d: 'completed' });
  r.nodes.a.branchResult = 'false';
  const edges = [{ ...edge('a', 'c'), sourceHandle: 'true' }, edge('b', 'c')];
  assert.equal(nextSteps(r, edges).size, 0);
  r.nodes.d.branchResult = 'true';
  assert.ok(nextSteps(r, [...edges, { ...edge('d', 'c'), sourceHandle: 'true' }]).has('c'));
});
