import test from 'node:test';
import assert from 'node:assert/strict';
import { alignment } from '../src/canvasAlignment';

const box = (id: string, x: number, y: number, width = 248, height = 104) =>
  ({ id, position: { x, y }, measured: { width, height } });

test('alignment uses screen distance, ignores hidden and moving nodes', () => {
  const moving = [box('a', 251, 99), box('b', 251, 310)];
  const nodes = [...moving, box('c', 245, 512), { ...box('d', 252, 99), hidden: true }];
  assert.equal(alignment(moving, nodes, 1).dx, -6);
  assert.equal(alignment(moving, nodes, 2).guides.length, 0);
  assert.equal(alignment(moving, nodes, 0.5).dy, undefined);
  assert.equal(alignment(moving, moving, 1).guides.length, 0);
});

test('nearest centre or edge on each axis wins, including exact zero', () => {
  const result = alignment([box('a', 300, 201)], [
    box('b', 324, 600, 200), box('c', 304, 700), box('d', 700, 180, 248, 128),
  ], 1);
  assert.equal(result.dx, 0);
  assert.equal(result.dy, 3);
  assert.equal(result.guides.length, 2);
  assert.equal(result.guides.find(g => g.axis === 'x')?.at, 424);
});

test('group snaps as one even if only a secondary node matches', () => {
  const moved = [box('a', 30, 50), box('b', 401, 305)];
  const result = alignment(moved, [box('c', 405, 800), box('d', 900, 301)], 1);
  assert.deepEqual([result.dx, result.dy], [4, -4]);
});
