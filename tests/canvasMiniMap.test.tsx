import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReactFlowProvider } from '@xyflow/react';
import { CanvasMiniMap } from '../src/components/CanvasMiniMap';

function render(width: number, dark: boolean) {
  const nodes = ['completed', 'waiting_approval', 'failed', 'running'].map((status, i) => ({
    id: String(i), width: 200, height: 100, position: { x: 0, y: i * 280 }, data: { state: { status } }
  }));
  return renderToStaticMarkup(<ReactFlowProvider initialNodes={nodes} initialWidth={width} initialHeight={720}>
    <CanvasMiniMap label="Navigator" dark={dark} manual={() => {}} focusNode={() => {}}/>
  </ReactFlowProvider>);
}
test('full map renders a labelled viewport and distinct workflow states', () => {
  const html = render(1280, true);
  for (const token of ['Navigator', 'react-flow__minimap-mask', '#9abfff', '#71dcb5', '#ffc16b', '#ff9299', '#89baff', 'width="174"']) {
    assert.ok(html.includes(token), token);
  }
});
test('compact map clears the action dock and narrow zoom controls', () => {
  assert.match(render(750, false), /bottom:64px/);
  const html = render(390, false);
  assert.match(html, /bottom:110px/);
  assert.match(html, /width="126"/);
  assert.match(html, /#3164b8/);
});
