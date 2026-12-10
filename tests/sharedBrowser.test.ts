import './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { claudeMcpConfig, codexMcpOverrides } from '../server/mcpAttach.js';
import {
  browserEvents,
  callBrowserTool,
  handleBrowserRpc,
  normalizeUrl,
  registerBrowserDriver,
  setBrowserEndpoint,
  setBrowserPaused,
  sharedBrowserSpec,
  type BrowserActivity,
  type BrowserDriver,
} from '../server/sharedBrowser.js';
import { mcpToken } from '../server/mcpAuth.js';

function fakeDriver() {
  const calls: string[] = [];
  let url = 'about:blank';
  const d: BrowserDriver = {
    async open(u) {
      calls.push(`open ${u}`);
      url = u;
    },
    async snapshot() {
      calls.push('snapshot');
      return { url, title: '登录', text: '欢迎回来', elements: [{ ref: 'e1', role: 'input:text', name: '用户名' }, { ref: 'e2', role: 'button', name: '登录' }] };
    },
    async click(ref) {
      calls.push(`click ${ref}`);
      if (ref !== 'e2') throw new Error(`页面上找不到 ${ref}`);
      return 'button "登录"';
    },
    async type(ref, text, submit) {
      calls.push(`type ${ref} ${text} ${submit}`);
      return 'input "用户名"';
    },
    async press(key) {
      calls.push(`press ${key}`);
    },
    async scroll(dy) {
      calls.push(`scroll ${dy}`);
    },
    async back() {
      calls.push('back');
    },
    async screenshot() {
      calls.push('screenshot');
      return Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    },
    state: () => ({ url, title: '登录', loading: false }),
    reveal: () => calls.push('reveal'),
  };
  return { d, calls };
}

const textOf = (r: { content: Array<{ type: string; text?: string }> }) => r.content.map((c) => c.text || '').join('\n');

describe('the shared browser', () => {
  test('without the desktop app, members are told to use the desktop app or Playwright', async () => {
    registerBrowserDriver(null);
    const r = await callBrowserTool('browser_open', { url: 'example.com' }, 'Claude');
    assert.equal(r.isError, true);
    assert.match(textOf(r), /只在桌面版里可用.*Playwright/);
    setBrowserEndpoint('http://127.0.0.1:4310');
    assert.equal(sharedBrowserSpec('Claude'), null, 'members get no browser tools then');
  });

  test('members open, read, click and type; each step is shown to the user as activity', async () => {
    const { d, calls } = fakeDriver();
    registerBrowserDriver(d);
    setBrowserPaused(false);
    const seen: BrowserActivity[] = [];
    const on = (a: BrowserActivity) => seen.push(a);
    browserEvents.on('activity', on);

    assert.match(textOf(await callBrowserTool('browser_open', { url: 'localhost:5173' }, 'Claude')), /已打开/);
    assert.equal(calls.includes('open http://localhost:5173'), true, 'a local address gets http://');
    await callBrowserTool('browser_open', { url: 'example.com' }, 'Claude');
    assert.ok(calls.includes('open https://example.com'), 'others get https://');

    const snap = textOf(await callBrowserTool('browser_snapshot', {}, 'Claude'));
    assert.match(snap, /\[e2\] button "登录"/);
    assert.match(snap, /欢迎回来/);
    await callBrowserTool('browser_type', { ref: 'e1', text: 'rinne', submit: true }, 'Claude');
    assert.ok(calls.includes('type e1 rinne true'));
    assert.match(textOf(await callBrowserTool('browser_click', { ref: 'e2' }, 'Claude')), /已点击 button "登录"/);
    const shot = await callBrowserTool('browser_screenshot', {}, 'Codex');
    assert.equal(shot.content[0].type, 'image');
    assert.ok(calls.includes('reveal'), 'the panel is brought up so the user sees it');

    browserEvents.off('activity', on);
    assert.deepEqual(seen.map((a) => `${a.actor}:${a.action}`).slice(-3), ['Claude:在 input "用户名" 输入并回车', 'Claude:点击 button "登录"', 'Codex:截图']);
  });

  test('a failure comes back as an error the member can read', async () => {
    const { d } = fakeDriver();
    registerBrowserDriver(d);
    const r = await callBrowserTool('browser_click', { ref: 'e9' }, 'Claude');
    assert.equal(r.isError, true);
    assert.match(textOf(r), /找不到 e9/);
    assert.equal((await callBrowserTool('browser_open', { url: 'javascript:alert(1)' }, 'Claude')).isError, true);
  });

  test('only http(s) pages can be opened', () => {
    assert.equal(normalizeUrl('localhost:5173/app'), 'http://localhost:5173/app');
    assert.equal(normalizeUrl('127.0.0.1:4310'), 'http://127.0.0.1:4310');
    assert.equal(normalizeUrl('example.com'), 'https://example.com');
    assert.equal(normalizeUrl('HTTP://Example.com/a?b=1'), 'HTTP://Example.com/a?b=1');
    for (const bad of ['javascript:alert(1)', 'file:///C:/secret.txt', 'data:text/html,hi', '', '   ', 'http://']) {
      assert.equal(normalizeUrl(bad), '', bad);
    }
  });

  test('when the user takes over, members are paused', async () => {
    const { d, calls } = fakeDriver();
    registerBrowserDriver(d);
    setBrowserPaused(true);
    const r = await callBrowserTool('browser_click', { ref: 'e2' }, 'Claude');
    assert.equal(r.isError, true);
    assert.match(textOf(r), /用户正在接手/);
    assert.equal(calls.length, 0, 'nothing reached the page');
    setBrowserPaused(false);
  });

  test('it is an MCP server every Claude / Codex member gets while the desktop app runs', async () => {
    const { d } = fakeDriver();
    registerBrowserDriver(d);
    setBrowserEndpoint('http://127.0.0.1:4310/');
    const spec = sharedBrowserSpec('Claude Haiku')!;
    assert.equal(spec.url, 'http://127.0.0.1:4310/mcp/browser?member=Claude%20Haiku');
    const token = mcpToken();
    assert.deepEqual(claudeMcpConfig([spec]), {
      mcpServers: {
        shared_browser: { type: 'http', url: spec.url, ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}) },
      },
    });
    assert.ok(codexMcpOverrides([spec], 'linux').args.some((a) => a.includes('mcp_servers.shared_browser.url')));

    const init = await handleBrowserRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, 'Claude');
    assert.equal((init!.result as { serverInfo: { name: string } }).serverInfo.name, 'rinne-shared-browser');
    const list = await handleBrowserRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, 'Claude');
    assert.ok((list!.result as { tools: Array<{ name: string }> }).tools.some((t) => t.name === 'browser_click'));
    assert.equal(await handleBrowserRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, 'Claude'), null);
  });
});
