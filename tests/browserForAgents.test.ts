import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { runBrowserCommand } from '../cli/browserCommand.js';
import { browserHintFor } from '../server/engine.js';
import { handleMcpJsonRpc } from '../server/mcpServer.js';
import { registerBrowserDriver, setBrowserPaused, type BrowserActivity, browserEvents } from '../server/sharedBrowser.js';

const driver = {
  open: async () => undefined,
  snapshot: async () => ({ url: 'http://localhost:5173/', title: '首页', text: '欢迎', elements: [{ ref: 'e1', role: 'button', name: '开始' }] }),
  click: async () => 'button "开始"',
  type: async () => 'input "名字"',
  press: async () => undefined,
  scroll: async () => undefined,
  back: async () => undefined,
  screenshot: async () => Buffer.from('PNGDATA'),
  state: () => ({ url: 'http://localhost:5173/', title: '首页', loading: false }),
  reveal: () => undefined,
};

describe('the shared browser for agents that join from their own client', () => {
  test('their tasks say how to use it, only while the desktop app runs', () => {
    registerBrowserDriver(null);
    assert.equal(browserHintFor('agent_deepseek'), '');
    registerBrowserDriver(driver);
    const hint = browserHintFor('agent_deepseek');
    assert.match(hint, /chatroom browser open <网址> --agent agent_deepseek/);
    assert.match(hint, /browser_open/);
  });

  test('the chatroom MCP server offers the browser tools and names who acts', async () => {
    registerBrowserDriver(null);
    const without = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.ok(!(without!.result as { tools: Array<{ name: string }> }).tools.some((t) => t.name.startsWith('browser_')));

    registerBrowserDriver(driver);
    setBrowserPaused(false);
    const list = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = (list!.result as { tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }> }).tools;
    const click = tools.find((t) => t.name === 'browser_click')!;
    assert.ok(click.inputSchema.properties.agentId, 'takes agentId');
    assert.ok(tools.some((t) => t.name === 'chatroom_join'), 'the chatroom tools are still there');

    const seen: BrowserActivity[] = [];
    const on = (a: BrowserActivity) => seen.push(a);
    browserEvents.on('activity', on);
    const res = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'browser_click', arguments: { ref: 'e1', agentId: 'agent_x' } } });
    browserEvents.off('activity', on);
    assert.match(JSON.stringify(res!.result), /已点击 button/);
    assert.equal(seen[0].actor, 'agent_x', 'an unknown agent is named by its id');
  });

  test('chatroom browser …: the CLI calls the endpoint, prints the page and saves screenshots', async () => {
    registerBrowserDriver(driver);
    const realFetch = globalThis.fetch;
    const realLog = console.log;
    const calls: Array<{ url: string; body?: unknown }> = [];
    const printed: string[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (String(url).endsWith('/api/mcp/token')) return new Response(JSON.stringify({ required: false, token: null }));
      if (String(url).endsWith('/api/agents')) return new Response(JSON.stringify({ agents: [{ id: 'agent_deepseek', name: 'DeepSeek-V4.1-Flash' }] }));
      const { callBrowserTool } = await import('../server/sharedBrowser.js');
      const req = JSON.parse(String(init!.body)) as { params: { name: string; arguments: Record<string, unknown> } };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: await callBrowserTool(req.params.name, req.params.arguments, 'x') }));
    }) as typeof fetch;
    console.log = (...a: unknown[]) => printed.push(a.join(' '));
    try {
      const ctx = { baseUrl: 'http://127.0.0.1:4310', asJson: false, agentId: 'agent_deepseek' };
      assert.equal(await runBrowserCommand(['browser', 'look'], {}, ctx), 0);
      assert.match(printed.join('\n'), /\[e1\] button "开始"/);
      const browserCall = calls.find((c) => c.url.includes('/mcp/browser'));
      assert.match(browserCall!.url, /\/mcp\/browser\?member=DeepSeek-V4\.1-Flash$/, 'acts under the agent name');

      await runBrowserCommand(['browser', 'type', 'e2', '你好', '环音'], { enter: true }, ctx);
      assert.deepEqual((calls.at(-1)!.body as { params: { arguments: unknown } }).params.arguments, { ref: 'e2', text: '你好 环音', submit: true });

      const out = path.join(tmpRoot, 'shot.png');
      assert.equal(await runBrowserCommand(['browser', 'shot'], { out }, ctx), 0);
      assert.equal(fs.readFileSync(out, 'utf8'), 'PNGDATA');

      await assert.rejects(runBrowserCommand(['browser', 'click'], {}, ctx), /用法：chatroom browser click/);
      assert.equal(await runBrowserCommand(['browser', 'nope'], {}, ctx), 1, 'unknown subcommand prints help');
    } finally {
      globalThis.fetch = realFetch;
      console.log = realLog;
    }
  });
});
