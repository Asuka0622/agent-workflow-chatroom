import test from 'node:test';
import assert from 'node:assert/strict';
import { directLinks } from '../src/canvasLinks';

const graph = ['ab', 'ac', 'bd', 'cd', 'de'].map(id => ({ id, source: id[0], target: id[1] }));

test('branch excludes sibling and nodes beyond merge', () => {
  const links = directLinks('b', graph);
  assert.deepEqual(links.neighbors, new Set(['a', 'd']));
  assert.deepEqual(links.edges, new Set(['ab', 'bd']));
});

test('merge includes both inputs and immediate output', () => {
  assert.deepEqual(directLinks('d', graph).neighbors, new Set(['b', 'c', 'e']));
});

test('isolated node has no preview, parallel edges retain both IDs', () => {
  assert.equal(directLinks('z', graph).neighbors.size, 0);
  const links = directLinks('a', [...graph, { ...graph[0], id: 'extra' }]);
  assert.deepEqual(links.edges, new Set(['ab', 'ac', 'extra']));
  assert.equal(links.neighbors.size, 2);
});
