import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startServer, type StartedServer } from '../server/index.js';

const TOKEN = 'unit-test-mcp-token';
let srv: StartedServer;
let base = '';

before(async () => {
  process.env.RINNE_MCP_TOKEN = TOKEN;
  srv = await startServer({ port: 0, dataDir: process.env.AGENT_WORKFLOW_DATA_DIR });
  base = `http://127.0.0.1:${srv.port}`;
});
after(async () => {
  await srv?.close();
  delete process.env.RINNE_MCP_TOKEN;
});

const list = () => JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
const call = (name: string) => JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: {} } });

function post(path: string, body: string, headers: Record<string, string> = {}) {
  return fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
}

describe('the MCP endpoints are not open to every program on the machine', () => {
  test('POST /mcp without a token is refused with a JSON-RPC 401 before anything runs', async () => {
    const r = await post('/mcp', call('chatroom_members'));
    assert.equal(r.status, 401);
    assert.match(r.headers.get('content-type') || '', /application\/json/);
    const body = (await r.json()) as { jsonrpc: string; error: { code: number; message: string } };
    assert.equal(body.jsonrpc, '2.0');
    assert.equal(body.error.code, -32001);
    assert.match(body.error.message, /令牌/);
  });

  test('a wrong or empty token is refused as well', async () => {
    assert.equal((await post('/mcp', list(), { Authorization: 'Bearer nope' })).status, 401);
    assert.equal((await post('/mcp', list(), { Authorization: `Bearer ${TOKEN}x` })).status, 401);
    assert.equal((await post('/mcp', list(), { 'X-Rinne-Token': 'nope' })).status, 401);
    assert.equal((await post('/mcp?token=nope', list())).status, 401);
  });

  test('the three ways of presenting the token all work', async () => {
    const ways: Array<{ path: string; headers: Record<string, string> }> = [
      { path: '/mcp', headers: { Authorization: `Bearer ${TOKEN}` } },
      { path: '/mcp', headers: { 'X-Rinne-Token': TOKEN } },
      { path: `/mcp?token=${TOKEN}`, headers: {} },
    ];
    for (const init of ways) {
      const r = await post(init.path, list(), init.headers);
      assert.equal(r.status, 200, init.path + JSON.stringify(init.headers));
      const body = (await r.json()) as { result: { tools: Array<{ name: string }> } };
      assert.ok(body.result.tools.some((t) => t.name === 'chatroom_join'));
    }
  });

  test('POST /mcp/browser is behind the same gate', async () => {
    const refused = await post('/mcp/browser?member=someone', list());
    assert.equal(refused.status, 401);
    const allowed = await post(`/mcp/browser?member=someone&token=${TOKEN}`, list());
    assert.equal(allowed.status, 200);
  });

  test('the tool list stays readable so a client can still discover the server', async () => {
    const r = await fetch(`${base}/mcp`);
    assert.equal(r.status, 200);
    const body = (await r.json()) as { tools: Array<{ name: string }> };
    assert.ok(Array.isArray(body.tools) && body.tools.length > 0);
  });

  test('the token can be read from the local API for the invite panel and the CLI', async () => {
    const r = await fetch(`${base}/api/mcp/token`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { required: true, token: TOKEN });
  });

  test('RINNE_MCP_TOKEN=off switches the check off for trusted setups', async () => {
    process.env.RINNE_MCP_TOKEN = 'off';
    try {
      assert.equal((await post('/mcp', list())).status, 200);
      assert.deepEqual(await (await fetch(`${base}/api/mcp/token`)).json(), { required: false, token: null });
    } finally {
      process.env.RINNE_MCP_TOKEN = TOKEN;
    }
    assert.equal((await post('/mcp', list())).status, 401, 'and it is back on afterwards');
  });

  test('without the variable a token is generated once and kept in the data folder', async () => {
    delete process.env.RINNE_MCP_TOKEN;
    try {
      const first = (await (await fetch(`${base}/api/mcp/token`)).json()) as { required: boolean; token: string };
      assert.equal(first.required, true);
      assert.ok(first.token.length >= 32);
      const second = (await (await fetch(`${base}/api/mcp/token`)).json()) as { token: string };
      assert.equal(second.token, first.token, 'stable across calls');
      assert.equal((await post(`/mcp?token=${first.token}`, list())).status, 200);
    } finally {
      process.env.RINNE_MCP_TOKEN = TOKEN;
    }
  });

  test('the data folder is a throwaway one', () => {
    assert.match(tmpRoot.replace(/\\/g, '/'), /rinne-test-/);
  });
});
