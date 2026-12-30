import test from 'node:test';
import assert from 'node:assert/strict';
import { composerAction } from '../src/composerAction';

const enter = { key: 'Enter', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
  repeat: false, keyCode: 13, isComposing: false };
const ctrl = { ...enter, ctrlKey: true };
const toggle = { ...ctrl, shiftKey: true };
const esc = { ...enter, key: 'Escape' };

test('regular chat keeps quick send, expanded drafts require deliberate send', () => {
  assert.equal(composerAction(enter, false, false), 'send');
  assert.equal(composerAction(enter, true, false), 'native');
  assert.equal(composerAction(ctrl, true, false), 'send');
  assert.equal(composerAction({ ...enter, metaKey: true }, true, false), 'send');
  for (const expanded of [true, false]) {
    assert.equal(composerAction({ ...enter, shiftKey: true }, expanded, false), 'native');
    assert.equal(composerAction(toggle, expanded, false), 'toggle');
    assert.equal(composerAction({ ...ctrl, repeat: true }, expanded, false), 'block');
    assert.equal(composerAction({ ...toggle, repeat: true }, expanded, false), 'block');
  }
});
test('suggestions consume Enter and Escape before draft actions', () => {
  assert.equal(composerAction(enter, true, true), 'menu');
  assert.equal(composerAction(esc, true, true), 'menu');
  assert.equal(composerAction(esc, true, false), 'collapse');
  assert.equal(composerAction(ctrl, true, true), 'block');
  assert.equal(composerAction(toggle, false, true), 'block');
});
test('IME confirmation never sends, toggles, or accepts suggestions', () => {
  for (const key of [enter, ctrl, toggle, esc]) {
    assert.equal(composerAction({ ...key, isComposing: true }, false, true), 'native');
    assert.equal(composerAction({ ...key, keyCode: 229 }, true, false), 'native');
  }
});