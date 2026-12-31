import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer, type StartedServer } from '../server/index.js';

const distDir = path.join(tmpRoot, 'dist');
let srv: StartedServer;
let base = '';

before(async () => {
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>rinne</title>');
  fs.writeFileSync(path.join(distDir, 'app.js'), 'console.log(1)');
  srv = await startServer({ port: 0, dataDir: process.env.AGENT_WORKFLOW_DATA_DIR, distDir });
  base = `http://127.0.0.1:${srv.port}`;
});
after(async () => {
  await srv?.close();
});

describe('the server does not advertise itself and does not answer HTML for missing files', () => {
  test('no x-powered-by header on API or page responses', async () => {
    for (const p of ['/api/health', '/', '/some/deep/link']) {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.headers.get('x-powered-by'), null, p);
    }
  });

  test('real API and MCP responses default to private, and pages withhold referrers', async () => {
    for (const p of ['/api/health', '/mcp', '/api/not-present']) {
      const r = await fetch(base + p);
      assert.equal(r.headers.get('cache-control'), 'no-store', p);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff', p);
      await r.arrayBuffer();
    }
    const page = await fetch(base + '/');
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.notEqual(page.headers.get('cache-control'), 'no-store', 'assets retain static caching');
    await page.arrayBuffer();
  });

  test('the UI origin can call a real read-only endpoint, unrelated pages cannot', async () => {
    const inApp = await fetch(base + '/api/health', { headers: { Origin: base } });
    assert.equal(inApp.status, 200);
    assert.equal((await inApp.json()).port, srv.port, 'reports the actual listening port, not a requested zero');
    const outside = await fetch(base + '/api/health', { headers: { Origin: 'https://other.example' } });
    assert.equal(outside.status, 403);
    assert.equal(outside.headers.get('cache-control'), 'no-store');
    await outside.arrayBuffer();
  });

  test('a missing static file is a 404, not the SPA shell', async () => {
    for (const p of ['/assets/missing.js', '/assets/missing.css', '/missing.json', '/favicon.ico', '/x.woff2', '/a.map']) {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.status, 404, p);
      assert.match(r.headers.get('content-type') || '', /text\/plain/, p);
      const text = await r.text();
      assert.equal(text, 'Not Found', p);
      assert.ok(!text.includes('<!doctype'), p);
    }
  });

  test('a file that does exist is still served', async () => {
    const r = await fetch(`${base}/app.js`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /console\.log/);
  });

  test('a deep link without an extension still opens the app', async () => {
    const r = await fetch(`${base}/runs/abc123`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') || '', /text\/html/);
    assert.match(await r.text(), /<title>rinne<\/title>/);
  });

  test('an unknown API route stays a JSON 404', async () => {
    const r = await fetch(`${base}/api/nope`);
    assert.equal(r.status, 404);
    assert.match(r.headers.get('content-type') || '', /application\/json/);
  });
});
