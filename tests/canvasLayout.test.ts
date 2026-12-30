import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeAutoLayout, bypassLanes } from '../src/canvasLayout.js';

const steps = [
  { id: 'start', dependsOn: [] },
  { id: 'fallback', dependsOn: ['start'] },
  { id: 'ok', dependsOn: ['start'] },
  { id: 'second', dependsOn: ['fallback'] },
  { id: 'first', dependsOn: ['ok'] },
  { id: 'end', dependsOn: ['second', 'first', 'start'] },
];
const edges = [
  { id: 'a', source: 'start', target: 'fallback', sourceHandle: 'false' },
  { id: 'b', source: 'start', target: 'ok', sourceHandle: 'true' },
  { id: 'direct', source: 'start', target: 'end' },
];

test('branch ports and parallel descendants retain matching columns', () => {
  const p = computeAutoLayout(steps, edges);
  assert.ok(p.ok.x < p.fallback.x);
  assert.equal(p.ok.x, p.first.x);
  assert.equal(p.fallback.x, p.second.x);
  assert.equal(p.start.x, p.end.x);
  assert.deepEqual(computeAutoLayout(steps, edges), p);
});
test('large nodes leave room below and beside them', () => {
  const p = computeAutoLayout(steps, edges, new Map([['ok', { height: 312, width: 416 }]]));
  assert.ok(p.first.y - p.ok.y >= 368);
  assert.ok(p.fallback.x - p.ok.x >= 416 + 48);
});
test('only obstructed long links detour', () => {
  const p = computeAutoLayout(steps, edges);
  const nodes = steps.map(n => ({ ...n, position: p[n.id] }));
  assert.equal(bypassLanes(nodes, edges).size, 0);
  nodes.push({ id: 'obstacle', position: { x: p.start.x, y: p.first.y }, dependsOn: [] });
  const lanes = bypassLanes(nodes, edges);
  assert.deepEqual([...lanes.keys()], ['direct']);
  assert.ok(lanes.get('direct')! < p.first.x || lanes.get('direct')! > p.second.x + 248);
});
test('missing references and cyclic imports still have finite coordinates', () => {
  const p = computeAutoLayout([{ id: 'x', dependsOn: ['y'] }, { id: 'y', dependsOn: ['x','missing'] }]);
  assert.ok(Number.isFinite(p.x.x) && p.x.x !== p.y.x);
});
