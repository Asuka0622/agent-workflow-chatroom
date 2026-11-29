/**
 * Reading MCP server definitions from whatever people paste or already have: `codex mcp add …` and
 * `claude mcp add …` commands, bare `npx` / `uvx` commands or URLs copied from a README, mcpServers
 * JSON (Claude Desktop / Claude Code / Cursor / Gemini / VS Code), and Codex's `[mcp_servers.<name>]`
 * TOML. Pure functions: shared by the plugin page, the local-config scan and the tests.
 */

export interface McpServerDraft {
  name: string;
  kind: 'mcp_stdio' | 'mcp_http';
  command?: string;
  args?: string[];
  url?: string;
  /** HTTP servers: streamable HTTP (default) or the older SSE transport */
  transport?: 'http' | 'sse';
  env?: Record<string, string>;
  headers?: Record<string, string>;
  /** something the user should know: a token that has to be filled in, an OAuth sign-in, … */
  note?: string;
  /** off in the source config */
  disabled?: boolean;
}

export interface McpParseResult {
  servers: McpServerDraft[];
  errors: string[];
}

const nonEmpty = <T extends object>(o: T | undefined): T | undefined => (o && Object.keys(o).length ? o : undefined);

function stripFence(text: string): string {
  const m = text.trim().match(/^```[a-zA-Z]*\s*\n([\s\S]*?)\n?```\s*$/);
  return m ? m[1].trim() : text.trim();
}

/**
 * A readable server name from a package: @upstash/context7-mcp → context7, mcp-server-fetch → fetch,
 * @playwright/mcp@latest → playwright (a generic package name falls back to its scope).
 */
export function nameFromPackage(pkg: string): string {
  let p = pkg.trim();
  const at = p.lastIndexOf('@');
  if (at > 0) p = p.slice(0, at); // drop @version; a leading @ is the scope
  const scope = p.startsWith('@') ? p.slice(1).split('/')[0] : '';
  const base = p.split('/').pop() || p;
  const cleaned = base.replace(/^(mcp-server-|server-|mcp-)/i, '').replace(/(-mcp-server|-mcp|_mcp|-server)$/i, '');
  if ((!cleaned || /^(mcp|server)$/i.test(cleaned)) && scope) return scope;
  return cleaned || base || 'mcp';
}

/** A readable server name from a URL: its main domain label (learn.microsoft.com → microsoft). */
function nameFromUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname === 'localhost' || /^[\d.]+$/.test(u.hostname)) return `local-${u.port || 'mcp'}`;
    const labels = u.hostname.split('.');
    return labels.length >= 2 ? labels[labels.length - 2] : labels[0] || 'mcp';
  } catch {
    return 'mcp';
  }
}

// ---------- shell-like tokenizing ----------

/** Split a command line into words, honouring '…' and "…" quotes and \-escapes inside double quotes. */
export function shellSplit(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let has = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && (line[i + 1] === '"' || line[i + 1] === '\\')) cur += line[++i];
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (has || cur) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += c;
      has = true;
    }
  }
  if (has || cur) out.push(cur);
  return out;
}

/** Join continuation lines (\ in bash, ^ in cmd, ` in PowerShell) so each command is one line. */
function commandLines(text: string): string[] {
  const joined = text.replace(/[\\^`][ \t]*\r?\n[ \t]*/g, ' ');
  return joined
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^\$\s+|^>\s+/, ''))
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('//'));
}

function splitKv(s: string, sep: '=' | ':'): [string, string] | null {
  const i = s.indexOf(sep);
  if (i <= 0) return null;
  return [s.slice(0, i).trim(), s.slice(i + 1).trim()];
}

function fromCommandAndArgs(name: string | undefined, words: string[]): McpServerDraft | null {
  if (!words.length) return null;
  const [first, ...rest] = words;
  if (/^https?:\/\//i.test(first)) return { name: name || nameFromUrl(first), kind: 'mcp_http', url: first };
  const pkg = rest.find((w) => !w.startsWith('-')) || first;
  return { name: name || nameFromPackage(/^(npx|uvx|bunx|pnpm|docker)$/i.test(first) ? pkg : first), kind: 'mcp_stdio', command: first, args: rest };
}

function parseCodexAdd(words: string[]): McpServerDraft | string {
  // codex mcp add <name> [--env K=V]… [--url URL] [--bearer-token-env-var VAR] [-- command args…]
  const sep = words.indexOf('--');
  const head = sep >= 0 ? words.slice(3, sep) : words.slice(3);
  const tail = sep >= 0 ? words.slice(sep + 1) : [];
  let name = '';
  let url = '';
  let bearerVar = '';
  const env: Record<string, string> = {};
  for (let i = 0; i < head.length; i++) {
    const w = head[i];
    if (w === '--env' || w === '-e') {
      const kv = splitKv(head[++i] || '', '=');
      if (kv) env[kv[0]] = kv[1];
    } else if (w.startsWith('--env=')) {
      const kv = splitKv(w.slice(6), '=');
      if (kv) env[kv[0]] = kv[1];
    } else if (w === '--url') url = head[++i] || '';
    else if (w.startsWith('--url=')) url = w.slice(6);
    else if (w === '--bearer-token-env-var') bearerVar = head[++i] || '';
    else if (w.startsWith('--')) {
      if (head[i + 1] && !head[i + 1].startsWith('-')) i++; // an option we do not use, with its value
    } else if (!name) name = w;
  }
  if (!name) return 'codex mcp add 后面缺少服务器名字';
  if (url) {
    return {
      name,
      kind: 'mcp_http',
      url,
      note: bearerVar ? `需要令牌：Codex 里从环境变量 ${bearerVar} 读取，这里请在「请求头」填 Authorization: Bearer <令牌>` : undefined,
    };
  }
  const server = fromCommandAndArgs(name, tail);
  if (!server) return `codex mcp add ${name}：没有找到 -- 后面的启动命令`;
  return { ...server, env: nonEmpty(env) };
}

function parseClaudeAdd(words: string[]): McpServerDraft | string {
  // claude mcp add [-t|--transport stdio|http|sse] [-e K=V]… [-H "K: V"]… [-s scope] <name> [-- ] <command|url> [args…]
  if (words[2] === 'add-json') {
    const name = words[3];
    const json = words.slice(4).join(' ');
    if (!name || !json) return 'claude mcp add-json 需要名字和一段 JSON';
    try {
      const server = fromJsonServer(name, JSON.parse(json));
      return server || `claude mcp add-json ${name}：JSON 里没有 command 或 url`;
    } catch {
      return `claude mcp add-json ${name}：后面的 JSON 格式不对`;
    }
  }
  const sep = words.indexOf('--');
  const head = sep >= 0 ? words.slice(3, sep) : words.slice(3);
  const afterSep = sep >= 0 ? words.slice(sep + 1) : [];
  let transport = '';
  const env: Record<string, string> = {};
  const headers: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < head.length; i++) {
    const w = head[i];
    if (w === '-t' || w === '--transport') transport = (head[++i] || '').toLowerCase();
    else if (w.startsWith('--transport=')) transport = w.slice(12).toLowerCase();
    else if (w === '-e' || w === '--env') {
      const kv = splitKv(head[++i] || '', '=');
      if (kv) env[kv[0]] = kv[1];
    } else if (w === '-H' || w === '--header') {
      const kv = splitKv(head[++i] || '', ':');
      if (kv) headers[kv[0]] = kv[1];
    } else if (w === '-s' || w === '--scope' || w === '--client-id' || w === '--callback-port') i++;
    else if (w.startsWith('-')) continue;
    else positional.push(w);
  }
  const [name, ...rest] = positional;
  if (!name) return 'claude mcp add 后面缺少服务器名字';
  const target = [...rest, ...afterSep];
  if (!target.length) return `claude mcp add ${name}：没有找到启动命令或网址`;
  if (transport === 'http' || transport === 'sse' || /^https?:\/\//i.test(target[0])) {
    return { name, kind: 'mcp_http', url: target[0], transport: transport === 'sse' ? 'sse' : 'http', headers: nonEmpty(headers) };
  }
  const server = fromCommandAndArgs(name, target)!;
  return { ...server, env: nonEmpty(env) };
}

// ---------- JSON ----------

function strMap(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (val !== undefined && val !== null && typeof val !== 'object') out[k] = String(val);
  }
  return nonEmpty(out);
}

/**
 * One server entry from any of the JSON dialects. `urlIsSse`: Gemini's settings use `httpUrl` for
 * streamable HTTP and `url` for SSE; elsewhere a bare `url` is streamable HTTP.
 */
function fromJsonServer(name: string, raw: unknown, urlIsSse = false): McpServerDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const type = typeof c.type === 'string' ? c.type.toLowerCase() : typeof c.transport === 'string' ? (c.transport as string).toLowerCase() : '';
  const disabled = c.disabled === true || c.enabled === false;
  const command = typeof c.command === 'string' ? c.command.trim() : '';
  // Gemini: httpUrl = streamable HTTP, url = SSE. Others: url (+ type).
  const httpUrl = typeof c.httpUrl === 'string' ? c.httpUrl.trim() : '';
  const url = typeof c.url === 'string' ? c.url.trim() : typeof c.serverUrl === 'string' ? (c.serverUrl as string).trim() : '';
  if (command && type !== 'http' && type !== 'sse') {
    return {
      name,
      kind: 'mcp_stdio',
      command,
      args: Array.isArray(c.args) ? c.args.map((x) => String(x)) : [],
      env: strMap(c.env),
      disabled: disabled || undefined,
    };
  }
  if (httpUrl || url) {
    const isSse = type === 'sse' || (!httpUrl && !type && (urlIsSse || /\/sse\/?$/.test(url)));
    return {
      name,
      kind: 'mcp_http',
      url: httpUrl || url,
      transport: isSse ? 'sse' : 'http',
      headers: strMap(c.headers) || strMap(c.http_headers),
      disabled: disabled || undefined,
    };
  }
  return null;
}

function parseJson(text: string): McpParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { servers: [], errors: ['看起来是 JSON，但格式不对：检查逗号、引号和括号是否完整。'] };
  }
  const obj = data as Record<string, unknown>;
  const map =
    (obj?.mcpServers as Record<string, unknown>) ||
    (obj?.servers as Record<string, unknown>) ||
    ((obj?.mcp as Record<string, unknown>)?.servers as Record<string, unknown>) ||
    null;
  const servers: McpServerDraft[] = [];
  const errors: string[] = [];
  if (map && typeof map === 'object') {
    const gemini = Object.values(map).some((v) => Boolean(v && typeof v === 'object' && 'httpUrl' in (v as object)));
    for (const [name, cfg] of Object.entries(map)) {
      const s = fromJsonServer(name, cfg, gemini);
      if (s) servers.push(s);
      else errors.push(`「${name}」没有 command 或 url，跳过`);
    }
    return { servers, errors };
  }
  // a single server object, or a bare { name: {command…} } map
  const single = fromJsonServer('mcp', obj);
  if (single) return { servers: [single], errors };
  for (const [name, cfg] of Object.entries(obj || {})) {
    const s = fromJsonServer(name, cfg);
    if (s) servers.push(s);
  }
  if (!servers.length) errors.push('JSON 里没找到 MCP 服务器：需要 mcpServers / servers，或带 command / url 的条目。');
  return { servers, errors };
}

// ---------- TOML (just enough for Codex's config.toml) ----------

class TomlReader {
  i = 0;
  constructor(private s: string) {}
  ws() {
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') this.i++;
      else if (c === '#') while (this.i < this.s.length && this.s[this.i] !== '\n') this.i++;
      else break;
    }
  }
  wsInline() {
    while (this.i < this.s.length && (this.s[this.i] === ' ' || this.s[this.i] === '\t')) this.i++;
  }
  fail(msg: string): never {
    const line = this.s.slice(0, this.i).split('\n').length;
    throw new Error(`第 ${line} 行：${msg}`);
  }
  str(): string {
    const s = this.s;
    if (s.startsWith('"""', this.i) || s.startsWith("'''", this.i)) {
      const q = s.slice(this.i, this.i + 3);
      const end = s.indexOf(q, this.i + 3);
      if (end < 0) this.fail('多行字符串没有结束');
      let body = s.slice(this.i + 3, end).replace(/^\r?\n/, '');
      this.i = end + 3;
      if (q === '"""') body = this.unescape(body);
      return body;
    }
    const q = s[this.i++];
    let out = '';
    while (this.i < s.length && s[this.i] !== q) {
      if (s[this.i] === '\n') this.fail('字符串没有结束');
      if (q === '"' && s[this.i] === '\\') {
        out += this.unescape(s.slice(this.i, this.i + (s[this.i + 1] === 'u' ? 6 : s[this.i + 1] === 'U' ? 10 : 2)));
        this.i += s[this.i + 1] === 'u' ? 6 : s[this.i + 1] === 'U' ? 10 : 2;
        continue;
      }
      out += s[this.i++];
    }
    if (this.i >= s.length) this.fail('字符串没有结束');
    this.i++;
    return out;
  }
  unescape(t: string): string {
    return t.replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (_, e: string) =>
      e[0] === 'u' || e[0] === 'U'
        ? String.fromCodePoint(parseInt(e.slice(1), 16))
        : ({ n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', b: '\b', f: '\f' } as Record<string, string>)[e] ?? e,
    );
  }
  key(): string[] {
    const parts: string[] = [];
    for (;;) {
      this.wsInline();
      const c = this.s[this.i];
      if (c === '"' || c === "'") parts.push(this.str());
      else {
        const m = /^[A-Za-z0-9_-]+/.exec(this.s.slice(this.i));
        if (!m) this.fail('键名不对');
        parts.push(m![0]);
        this.i += m![0].length;
      }
      this.wsInline();
      if (this.s[this.i] === '.') {
        this.i++;
        continue;
      }
      return parts;
    }
  }
  value(): unknown {
    this.wsInline();
    const s = this.s;
    const c = s[this.i];
    if (c === '"' || c === "'") return this.str();
    if (c === '[') {
      this.i++;
      const arr: unknown[] = [];
      for (;;) {
        this.ws();
        if (s[this.i] === ']') {
          this.i++;
          return arr;
        }
        arr.push(this.value());
        this.ws();
        if (s[this.i] === ',') this.i++;
        else if (s[this.i] !== ']') this.fail('数组里缺少逗号');
      }
    }
    if (c === '{') {
      this.i++;
      const obj: Record<string, unknown> = {};
      for (;;) {
        this.wsInline();
        if (s[this.i] === '}') {
          this.i++;
          return obj;
        }
        const k = this.key();
        this.wsInline();
        if (s[this.i] !== '=') this.fail('内联表缺少 =');
        this.i++;
        setPath(obj, k, this.value());
        this.wsInline();
        if (s[this.i] === ',') this.i++;
      }
    }
    const m = /^(true|false|[+-]?\d[\d_]*(\.\d+)?([eE][+-]?\d+)?|[0-9T:.+-Z]+)/.exec(s.slice(this.i));
    if (!m) this.fail('看不懂这个值');
    this.i += m![0].length;
    if (m![0] === 'true') return true;
    if (m![0] === 'false') return false;
    const n = Number(m![0].replace(/_/g, ''));
    return Number.isFinite(n) ? n : m![0];
  }
}

function setPath(root: Record<string, unknown>, keys: string[], value: unknown): void {
  let o = root;
  for (const k of keys.slice(0, -1)) {
    if (!o[k] || typeof o[k] !== 'object' || Array.isArray(o[k])) o[k] = {};
    o = o[k] as Record<string, unknown>;
  }
  o[keys[keys.length - 1]] = value;
}

/** Parse a TOML document (the subset config files use) into an object. Throws with a line number. */
export function parseToml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const r = new TomlReader(text);
  let table: Record<string, unknown> = root;
  for (;;) {
    r.ws();
    if (r.i >= text.length) return root;
    if (text[r.i] === '[') {
      const isArray = text[r.i + 1] === '[';
      r.i += isArray ? 2 : 1;
      const keys = r.key();
      r.i += isArray ? 2 : 1;
      if (isArray) {
        // array of tables: keep the last one, enough for skipping them
        let o = root;
        for (const k of keys.slice(0, -1)) o = (o[k] ??= {}) as Record<string, unknown>;
        const list = ((o[keys[keys.length - 1]] as unknown[]) ??= []) as unknown[];
        const t: Record<string, unknown> = {};
        list.push(t);
        table = t;
      } else {
        let o = root;
        for (const k of keys) {
          if (!o[k] || typeof o[k] !== 'object' || Array.isArray(o[k])) o[k] = {};
          o = o[k] as Record<string, unknown>;
        }
        table = o;
      }
      continue;
    }
    const keys = r.key();
    r.wsInline();
    if (text[r.i] !== '=') r.fail('缺少 =');
    r.i++;
    setPath(table, keys, r.value());
  }
}

function fromCodexServer(name: string, raw: unknown): McpServerDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const disabled = c.enabled === false || undefined;
  if (typeof c.command === 'string' && c.command.trim()) {
    const passVars = Array.isArray(c.env_vars) ? c.env_vars.map((v) => (typeof v === 'string' ? v : String((v as { name?: string })?.name || ''))).filter(Boolean) : [];
    return {
      name,
      kind: 'mcp_stdio',
      command: c.command.trim(),
      args: Array.isArray(c.args) ? c.args.map((x) => String(x)) : [],
      env: strMap(c.env),
      disabled,
      note: passVars.length ? `Codex 还会转交这些环境变量：${passVars.join('、')}；在这里需要的话请填进「环境变量」` : undefined,
    };
  }
  if (typeof c.url === 'string' && c.url.trim()) {
    const bearer = typeof c.bearer_token_env_var === 'string' ? c.bearer_token_env_var : '';
    return {
      name,
      kind: 'mcp_http',
      url: c.url.trim(),
      transport: 'http',
      headers: strMap(c.http_headers),
      disabled,
      note: bearer ? `Codex 从环境变量 ${bearer} 读取令牌：这里请在「请求头」填 Authorization: Bearer <令牌>` : undefined,
    };
  }
  return null;
}

/** MCP servers in a Codex config.toml (or a snippet of one). */
export function parseCodexToml(text: string): McpParseResult {
  let doc: Record<string, unknown>;
  try {
    doc = parseToml(text);
  } catch (err) {
    return { servers: [], errors: [`Codex 配置格式不对：${err instanceof Error ? err.message : String(err)}`] };
  }
  const map = (doc.mcp_servers || {}) as Record<string, unknown>;
  const servers: McpServerDraft[] = [];
  const errors: string[] = [];
  for (const [name, cfg] of Object.entries(map)) {
    const s = fromCodexServer(name, cfg);
    if (s) servers.push(s);
    else errors.push(`「${name}」没有 command 或 url，跳过`);
  }
  if (!servers.length && !errors.length) errors.push('没找到 [mcp_servers.名字] 配置。');
  return { servers, errors };
}

/** Read MCP servers out of whatever was pasted. */
export function parseMcpText(raw: string): McpParseResult {
  const text = stripFence(raw || '');
  if (!text) return { servers: [], errors: [] };
  if (/^\s*\[mcp_servers[.\]]/m.test(text)) return parseCodexToml(text);
  if (text.startsWith('{') || text.startsWith('[')) return parseJson(text);

  const servers: McpServerDraft[] = [];
  const errors: string[] = [];
  for (const line of commandLines(text)) {
    const words = shellSplit(line);
    const lower = words.map((w) => w.toLowerCase());
    let result: McpServerDraft | string | null = null;
    if (lower[0] === 'codex' && lower[1] === 'mcp' && lower[2] === 'add') result = parseCodexAdd(words);
    else if (lower[0] === 'claude' && lower[1] === 'mcp' && (lower[2] === 'add' || lower[2] === 'add-json')) result = parseClaudeAdd(words);
    else if (/^https?:\/\//i.test(words[0])) result = { name: nameFromUrl(words[0]), kind: 'mcp_http', url: words[0], transport: /\/sse\/?$/.test(words[0]) ? 'sse' : 'http' };
    else if (/^(npx|uvx|bunx|pnpm|node|python3?|uv|docker|deno)(\.cmd|\.exe)?$/i.test(words[0])) result = fromCommandAndArgs(undefined, words);
    else result = `看不懂这一行：${line.slice(0, 60)}${line.length > 60 ? '…' : ''}`;
    if (typeof result === 'string') errors.push(result);
    else if (result) servers.push(result);
  }
  return { servers, errors };
}

/** A safe, unique server key for Claude / Codex (letters, digits, - and _). */
export function mcpServerKey(name: string, taken: Set<string>): string {
  const base =
    name
      .normalize('NFKD')
      .replace(/[^A-Za-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 40) || 'mcp';
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
  taken.add(key);
  return key;
}
