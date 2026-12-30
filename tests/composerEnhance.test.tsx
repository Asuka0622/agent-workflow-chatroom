import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComposerEnhance } from '../src/components/ComposerEnhance';

function render(value: string, disabled = false) {
  const unexpected = () => { throw Error('unexpected change'); };
  return renderToStaticMarkup(<ComposerEnhance value={value} disabled={disabled}
    onOpen={unexpected} onChange={unexpected} />);
}
test('enhancement is idle until requested and never submits a form', () => {
  const html = render('写一份周报');
  assert.match(html, /type="button"/);
  assert.match(html, /aria-label="增强提示词"/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /disabled|写一份周报|<textarea/);
});
test('empty drafts and voice or send transitions disable generation', () => {
  assert.match(render('   '), /disabled/);
  assert.match(render('写一份周报', true), /disabled/);
});
