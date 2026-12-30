import test from 'node:test';
import assert from 'node:assert/strict';
import { changeText, acknowledge, type Drafts } from '../src/inspectorDrafts';
import type { WorkflowNodeConfig } from '../shared/types';

const a = { id: 'a', title: 'A', promptTemplate: 'base' } as WorkflowNodeConfig;
const b = { ...a, id: 'b', title: 'B' };
test('node edits stay separate and resetting one leaves the other intact', () => {
  let drafts: Drafts = changeText(new Map(), a, 'title', 'A2');
  drafts = changeText(drafts, b, 'title', 'B2');
  assert.equal(drafts.get('a')?.title, 'A2');
  drafts = acknowledge(drafts, 'a', drafts.get('a')!);
  assert.equal(drafts.has('a'), false);
  assert.deepEqual(drafts.get('b'), { title: 'B2' });
});
test('acknowledging an earlier write does not erase newer typing', () => {
  let drafts = changeText(new Map(), a, 'title', 'A2');
  drafts = changeText(drafts, a, 'promptTemplate', '');
  const sent = drafts.get('a')!;
  drafts = changeText(drafts, a, 'promptTemplate', prev => prev + 'next');
  assert.deepEqual(acknowledge(drafts, 'a', sent).get('a'), { promptTemplate: 'next' });
});
test('changing a field back removes the draft, including default condition text', () => {
  const drafts = changeText(new Map(), a, 'conditionPattern', 'NO');
  assert.equal(changeText(drafts, a, 'conditionPattern', 'PASS').size, 0);
});