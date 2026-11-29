import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { MCP_CATALOG, buildFromCatalog } from '../shared/mcpCatalog.js';
import { mcpServerKey, nameFromPackage, parseMcpText, parseToml, shellSplit } from '../shared/mcpImport.js';

describe('adding MCP servers: whatever gets pasted', () => {
  test('codex mcp add: stdio with env, and remote with --url', () => {
    const r = parseMcpText(
      [
        'codex mcp add context7 --env CONTEXT7_KEY=abc -- npx -y @upstash/context7-mcp',
        '$ codex mcp add openaiDeveloperDocs --url https://developers.openai.com/mcp',
      ].join('\n'),
    );
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.servers[0], {
      name: 'context7',
      kind: 'mcp_stdio',
      command: 'npx',
      args: ['-y', '@upstash/context7-mcp'],
      env: { CONTEXT7_KEY: 'abc' },
    });
    assert.equal(r.servers[1].kind, 'mcp_http');
    assert.equal(r.servers[1].url, 'https://developers.openai.com/mcp');
  });

  test('claude mcp add: http with a header, stdio after --, sse, add-json', () => {
    const r = parseMcpText(
      [
        'claude mcp add --transport http github https://api.githubcopilot.com/mcp/ --header "Authorization: Bearer ghp_x"',
        'claude mcp add --transport stdio db -- npx -y @bytebase/dbhub --dsn "postgresql://u:p@h/db"',
        'claude mcp add --transport sse asana https://mcp.asana.com/sse',
        `claude mcp add-json weather '{"type":"stdio","command":"node","args":["w.js"],"env":{"K":"v"}}'`,
        'claude mcp add -e API_KEY=1 -s user airtable -- npx -y airtable-mcp-server',
      ].join('\n'),
    );
    assert.deepEqual(r.errors, []);
    const [gh, db, asana, weather, airtable] = r.servers;
    assert.deepEqual([gh.name, gh.kind, gh.url, gh.headers], ['github', 'mcp_http', 'https://api.githubcopilot.com/mcp/', { Authorization: 'Bearer ghp_x' }]);
    assert.deepEqual(db.args, ['-y', '@bytebase/dbhub', '--dsn', 'postgresql://u:p@h/db']);
    assert.equal(asana.transport, 'sse');
    assert.deepEqual([weather.command, weather.args, weather.env], ['node', ['w.js'], { K: 'v' }]);
    assert.deepEqual([airtable.name, airtable.env], ['airtable', { API_KEY: '1' }]);
  });

  test('bare npx / uvx commands and URLs from a README, with line continuations', () => {
    const r = parseMcpText('npx -y @playwright/mcp@latest\nuvx mcp-server-fetch\nhttps://learn.microsoft.com/api/mcp\nnpx -y \\\n  @modelcontextprotocol/server-memory');
    assert.deepEqual(r.errors, []);
    assert.deepEqual(
      r.servers.map((s) => [s.name, s.kind]),
      [['playwright', 'mcp_stdio'], ['fetch', 'mcp_stdio'], ['microsoft', 'mcp_http'], ['memory', 'mcp_stdio']],
    );
  });

  test('mcpServers JSON keeps env and headers; VS Code and Gemini dialects', () => {
    const claude = parseMcpText(
      '```json\n{"mcpServers":{"gh":{"command":"npx","args":["-y","x"],"env":{"TOKEN":"t"}},"remote":{"type":"sse","url":"https://a/sse","headers":{"X":"1"}},"bad":{}}}\n```',
    );
    assert.deepEqual(claude.servers[0].env, { TOKEN: 't' });
    assert.deepEqual([claude.servers[1].transport, claude.servers[1].headers], ['sse', { X: '1' }]);
    assert.equal(claude.errors.length, 1, 'the empty entry is reported, not silently dropped');
    const vscode = parseMcpText('{"servers":{"ms":{"type":"http","url":"https://learn.microsoft.com/api/mcp"}}}');
    assert.deepEqual([vscode.servers[0].name, vscode.servers[0].transport], ['ms', 'http']);
    const gemini = parseMcpText('{"mcpServers":{"g":{"httpUrl":"https://x/mcp"},"s":{"url":"https://y/events"}}}');
    assert.deepEqual(gemini.servers.map((s) => s.transport), ['http', 'sse']);
  });

  test("Codex config.toml: tables, env sub-table, literal paths, multi-line arrays, disabled", () => {
    const toml = [
      '# Codex config',
      'model = "gpt-5"',
      "[projects.'d:\\gpt\\rea']",
      'trust_level = "trusted"',
      '[mcp_servers.node_repl]',
      "command = 'C:\\Users\\me\\node_repl.exe'",
      'args = [',
      '  "--flag", # comment',
      '  "x",',
      ']',
      'env_vars = ["PIPE_PATH"]',
      'startup_timeout_sec = 120',
      '[mcp_servers.node_repl.env]',
      'NODE_PATH = "C:\\\\node"',
      '[mcp_servers.docs]',
      'url = "https://developers.openai.com/mcp"',
      'enabled = false',
      'http_headers = { "X-Team" = "a", Accept = "b" }',
    ].join('\n');
    const r = parseMcpText(toml);
    assert.deepEqual(r.errors, []);
    const [repl, docs] = r.servers;
    assert.equal(repl.command, 'C:\\Users\\me\\node_repl.exe', 'literal string keeps backslashes');
    assert.deepEqual(repl.args, ['--flag', 'x']);
    assert.deepEqual(repl.env, { NODE_PATH: 'C:\\node' });
    assert.match(repl.note || '', /PIPE_PATH/);
    assert.deepEqual([docs.kind, docs.disabled, docs.headers], ['mcp_http', true, { 'X-Team': 'a', Accept: 'b' }]);
  });

  test('broken input is explained', () => {
    assert.match(parseMcpText('{ "mcpServers": ').errors[0], /格式不对/);
    assert.match(parseMcpText('[mcp_servers.x]\ncommand = "unterminated').errors[0], /第 2 行/);
    assert.match(parseMcpText('hello world').errors[0], /看不懂这一行/);
    assert.match(parseMcpText('codex mcp add').errors[0], /缺少服务器名字/);
    assert.deepEqual(parseMcpText('   '), { servers: [], errors: [] });
  });

  test('helpers: words, names, keys, TOML values', () => {
    assert.deepEqual(shellSplit(`a "b c" 'd "e"' f\\g ""`), ['a', 'b c', 'd "e"', 'f\\g', '']);
    assert.equal(nameFromPackage('@upstash/context7-mcp'), 'context7');
    assert.equal(nameFromPackage('@playwright/mcp@latest'), 'playwright');
    assert.equal(nameFromPackage('chrome-devtools-mcp@latest'), 'chrome-devtools');
    const taken = new Set<string>();
    assert.deepEqual([mcpServerKey('GitHub（官方远程）', taken), mcpServerKey('github', taken), mcpServerKey('思考', taken)], ['github', 'github-2', 'mcp']);
    assert.deepEqual(parseToml('a = [1, 2]\nb = { c = true }\n"d.e" = \'x\''), { a: [1, 2], b: { c: true }, 'd.e': 'x' });
  });

  test('catalog entries are complete and fill their inputs', () => {
    const ids = new Set<string>();
    for (const e of MCP_CATALOG) {
      assert.ok(!ids.has(e.id), `duplicate ${e.id}`);
      ids.add(e.id);
      assert.ok(e.kind === 'mcp_stdio' ? e.command : e.url, e.id);
      assert.match(e.docs, /^https:\/\//, e.id);
    }
    const gh = MCP_CATALOG.find((e) => e.id === 'github')!;
    assert.deepEqual(buildFromCatalog(gh, {}).missing, ['GitHub 个人访问令牌（PAT）']);
    assert.deepEqual(buildFromCatalog(gh, { token: 'abc' }).headers, { Authorization: 'Bearer abc' });
    const git = MCP_CATALOG.find((e) => e.id === 'git')!;
    assert.deepEqual(buildFromCatalog(git, {}).args, ['mcp-server-git'], 'optional input left out');
    assert.deepEqual(buildFromCatalog(git, { repo: 'D:\\p' }).args, ['mcp-server-git', '--repository', 'D:\\p']);
  });
});
