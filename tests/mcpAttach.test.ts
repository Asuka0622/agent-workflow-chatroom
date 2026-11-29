import { fakeProvider, tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { WorkbenchPlugin } from '../shared/types.js';
import { buildCliInvocation } from '../server/cliRunner.js';
import { claudeMcpConfig, codexMcpOverrides, enabledMcpSpecs, launchCommand, writeClaudeMcpConfig } from '../server/mcpAttach.js';
import { probeHttp, probeStdio } from '../server/mcpProbe.js';

const FAKE_MCP = path.join(__dirname, 'fixtures', 'fake-mcp.mjs');
const plugin = (p: Partial<WorkbenchPlugin>): WorkbenchPlugin => ({
  id: p.name || 'x',
  name: 'x',
  kind: 'mcp_stdio',
  description: '',
  enabled: true,
  updatedAt: '',
  ...p,
});

describe('MCP servers reach the members', () => {
  const specs = enabledMcpSpecs([
    plugin({ name: 'Context7', command: 'npx', args: ['-y', '@upstash/context7-mcp'], env: { API_KEY: 'k1' } }),
    plugin({ name: 'GitHub（官方远程）', kind: 'mcp_http', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ghp_x', 'X-Team': 'a' } }),
    plugin({ name: 'asana', kind: 'mcp_http', url: 'https://mcp.asana.com/sse', transport: 'sse' }),
    plugin({ name: 'off', command: 'npx', enabled: false }),
    plugin({ name: 'Git 状态', kind: 'cli_tool', command: 'git' }),
  ]);

  test('only enabled MCP plugins, with safe unique keys', () => {
    assert.deepEqual(specs.map((s) => s.key), ['context7', 'github', 'asana']);
  });

  test('Windows wraps npx / uvx in cmd /c; an .exe path is left alone', () => {
    assert.deepEqual(launchCommand('npx', ['-y', 'p'], 'win32'), { command: 'cmd', args: ['/c', 'npx', '-y', 'p'] });
    assert.deepEqual(launchCommand('C:\\t\\srv.exe', [], 'win32'), { command: 'C:\\t\\srv.exe', args: [] });
    assert.deepEqual(launchCommand('npx', ['p'], 'linux'), { command: 'npx', args: ['p'] });
  });

  test('Claude: config JSON with stdio / http / sse, written once per content', () => {
    const cfg = claudeMcpConfig(specs, 'linux');
    assert.deepEqual(cfg.mcpServers.context7, { type: 'stdio', command: 'npx', args: ['-y', '@upstash/context7-mcp'], env: { API_KEY: 'k1' } });
    assert.deepEqual((cfg.mcpServers.github as { type: string }).type, 'http');
    assert.deepEqual((cfg.mcpServers.asana as { type: string }).type, 'sse');
    const a = writeClaudeMcpConfig(tmpRoot, specs);
    const b = writeClaudeMcpConfig(tmpRoot, specs);
    assert.equal(a, b);
    assert.ok(fs.readFileSync(a, 'utf8').includes('context7'));
  });

  test('Codex: -c overrides, secrets as environment variables, SSE skipped', () => {
    const r = codexMcpOverrides(specs, 'linux');
    const flat = r.args.filter((x) => x !== '-c');
    assert.ok(flat.includes("mcp_servers.context7.command='npx'"));
    assert.ok(flat.includes("mcp_servers.context7.args=['-y','@upstash/context7-mcp']"));
    assert.ok(flat.includes("mcp_servers.context7.env_vars=['API_KEY']"));
    assert.ok(flat.includes("mcp_servers.github.bearer_token_env_var='RINNE_MCP_GITHUB_TOKEN'"));
    assert.ok(flat.includes("mcp_servers.github.http_headers={'X-Team'='a'}"));
    assert.ok(!flat.join(' ').includes('ghp_x') && !flat.join(' ').includes('k1'), 'no secret on the command line');
    assert.deepEqual(r.env, { API_KEY: 'k1', RINNE_MCP_GITHUB_TOKEN: 'ghp_x' });
    assert.match(r.skipped[0], /asana.*SSE/);
  });

  test('the CLI invocation: Claude gets --mcp-config + --allowedTools before the options; Codex gets -c after exec', () => {
    const mcp = { specs, claudeConfigPath: 'C:\\data dir\\mcp\\c.json' };
    const claude = buildCliInvocation(fakeProvider('c', 'ok', '', { command: 'claude', args: ['-p', '--output-format', 'text'] }), 'p', { mcp, platform: 'win32' });
    const i = claude.args.indexOf('--mcp-config');
    assert.ok(i >= 0 && i < claude.args.indexOf('-p'));
    assert.equal(claude.args[i + 1], '"C:\\data dir\\mcp\\c.json"', 'a path with spaces is quoted for the shell');
    assert.deepEqual(claude.args.slice(i + 2, i + 6), ['--allowedTools', 'mcp__context7', 'mcp__github', 'mcp__asana']);
    const codex = buildCliInvocation(fakeProvider('x', 'ok', '', { command: 'codex', args: ['exec', '-'] }), 'p', { mcp, platform: 'linux' });
    assert.equal(codex.args[0], 'exec');
    assert.equal(codex.args[1], '-c');
    assert.equal(codex.extraEnv.RINNE_MCP_GITHUB_TOKEN, 'ghp_x');
    assert.equal(codex.args[codex.args.length - 1], '-');
    const plain = buildCliInvocation(fakeProvider('n', 'ok'), 'p', { mcp });
    assert.ok(!plain.args.includes('--mcp-config') && !plain.args.includes('-c'), 'other CLIs are untouched');
  });
});

describe('MCP test button: a real handshake', () => {
  test('stdio: lists the tools and passes env', async () => {
    const r = await probeStdio('node', [FAKE_MCP], { cwd: tmpRoot, env: { FAKE_MCP_TOKEN: 'abc' } });
    assert.equal(r.ok, true, r.message);
    assert.deepEqual(r.tools, ['echo', 'env_abc']);
    assert.match(r.message, /连上了.*fake-mcp.*2 个工具/);
  });

  test('stdio: a server that exits is explained', async () => {
    const r = await probeStdio('node', [FAKE_MCP, 'crash'], { cwd: tmpRoot });
    assert.equal(r.ok, false);
    assert.match(r.message, /退出码 3[\s\S]*boom/);
  });

  test('http: session header, SSE reply, and a 401', async () => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        if (req.headers.authorization !== 'Bearer ok') {
          res.writeHead(401).end();
          return;
        }
        const msg = JSON.parse(body);
        if (msg.method === 'initialize') {
          res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'web' } } }));
        } else if (msg.method === 'tools/list') {
          assert.equal(req.headers['mcp-session-id'], 's1');
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'search' }] } })}\n\n`);
        } else {
          res.writeHead(202).end();
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    try {
      const ok = await probeHttp(url, { Authorization: 'Bearer ok' });
      assert.equal(ok.ok, true, ok.message);
      assert.deepEqual(ok.tools, ['search']);
      const denied = await probeHttp(url, {});
      assert.equal(denied.ok, false);
      assert.match(denied.message, /要求登录.*401/);
    } finally {
      server.close();
    }
  });
});
