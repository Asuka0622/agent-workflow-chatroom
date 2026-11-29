/**
 * "Does this MCP server actually work here?" Start it (or call its URL), do the MCP handshake and list
 * its tools, the way `codex mcp list` / `claude mcp list` check servers. Nothing else is called.
 */
import { execFile, spawn } from 'node:child_process';
import type { WorkbenchPlugin } from '../shared/types.js';

const PROTOCOL = '2025-06-18';
const CLIENT = { name: 'rinne-relay', version: '1.0.0' };

export interface McpProbeResult {
  ok: boolean;
  ms: number;
  tools: string[];
  serverName?: string;
  message: string;
}

function summarize(tools: string[], serverName: string | undefined, ms: number): string {
  const secs = (ms / 1000).toFixed(1);
  const list = tools.slice(0, 12).join('、') + (tools.length > 12 ? ` 等 ${tools.length} 个` : '');
  return `连上了（${secs}s${serverName ? ` · ${serverName}` : ''}）：${tools.length} 个工具${tools.length ? `：${list}` : ''}`;
}

/** Why a local server failed to start, in plain words. */
function startHint(command: string, stderr: string): string {
  const c = command.toLowerCase();
  if (/is not recognized|not found|ENOENT|不是内部或外部命令/i.test(stderr)) {
    if (c === 'npx' || c === 'npm') return '本机没有 npx：需要先安装 Node.js（https://nodejs.org）。';
    if (c === 'uvx' || c === 'uv') return '本机没有 uvx：需要先安装 uv（https://docs.astral.sh/uv/）。';
    return `本机找不到命令「${command}」。`;
  }
  if (/E404|404 Not Found|No matching distribution|not found in the package registry/i.test(stderr)) return '找不到这个包：检查包名是否写对。';
  return '';
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined);
  } else {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
}

const quote = (a: string) => (process.platform === 'win32' && /\s/.test(a) && !a.startsWith('"') ? `"${a}"` : a);

export function probeStdio(
  command: string,
  args: string[],
  opts: { cwd: string; env?: Record<string, string>; timeoutMs?: number },
): Promise<McpProbeResult> {
  const start = Date.now();
  const timeoutMs = opts.timeoutMs ?? 90_000;
  return new Promise((resolve) => {
    let settled = false;
    let stderr = '';
    let buf = '';
    let serverName: string | undefined;
    const child = spawn(command, args.map(quote), {
      cwd: opts.cwd,
      shell: process.platform === 'win32',
      windowsHide: true,
      env: { ...process.env, ...(opts.env || {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const finish = (r: Omit<McpProbeResult, 'ms'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killTree(child.pid);
      resolve({ ...r, ms: Date.now() - start });
    };
    const send = (msg: object) => {
      try {
        child.stdin.write(`${JSON.stringify(msg)}\n`);
      } catch {
        // the server already exited; the close handler reports it
      }
    };
    const timer = setTimeout(() => {
      const hint = startHint(command, stderr);
      finish({
        ok: false,
        tools: [],
        message: `${Math.round(timeoutMs / 1000)} 秒内没有完成握手。${hint || '第一次用 npx / uvx 会先下载，可以再点一次测试。'}${stderr.trim() ? `\n${stderr.trim().slice(-300)}` : ''}`,
      });
    }, timeoutMs);
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
      if (stderr.length > 20_000) stderr = stderr.slice(-10_000);
    });
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('{')) continue;
        let msg: { id?: number; result?: Record<string, unknown>; error?: { message?: string } };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          if (msg.error) return finish({ ok: false, tools: [], message: `握手被拒绝：${msg.error.message || '未知错误'}` });
          serverName = (msg.result?.serverInfo as { name?: string } | undefined)?.name;
          send({ jsonrpc: '2.0', method: 'notifications/initialized' });
          send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
        } else if (msg.id === 2) {
          const tools = ((msg.result?.tools as Array<{ name?: string }>) || []).map((t) => String(t.name || '')).filter(Boolean);
          return finish({ ok: true, tools, serverName, message: summarize(tools, serverName, Date.now() - start) });
        }
      }
    });
    child.on('error', (err) => finish({ ok: false, tools: [], message: `启动失败：${err.message}` }));
    child.on('close', (code) => {
      const hint = startHint(command, stderr);
      finish({
        ok: false,
        tools: [],
        message: `服务器没完成握手就退出了（退出码 ${code}）。${hint}${stderr.trim() ? `\n${stderr.trim().slice(-400)}` : ''}`,
      });
    });
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT } });
  });
}

/** A JSON-RPC reply from a streamable HTTP server: plain JSON, or the first event of an SSE stream. */
async function readRpc(res: Response): Promise<{ result?: Record<string, unknown>; error?: { message?: string } } | null> {
  const text = await res.text();
  const type = res.headers.get('content-type') || '';
  if (type.includes('text/event-stream')) {
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        try {
          const msg = JSON.parse(line.slice(5).trim());
          if (msg && (msg.result || msg.error)) return msg;
        } catch {
          // keep looking
        }
      }
    }
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function probeHttp(url: string, headers: Record<string, string> = {}, timeoutMs = 20_000): Promise<McpProbeResult> {
  const start = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const base = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers };
  try {
    const init = await fetch(url, {
      method: 'POST',
      headers: base,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT } }),
      signal: ac.signal,
    });
    if (init.status === 401 || init.status === 403) {
      return { ok: false, ms: Date.now() - start, tools: [], message: `服务器要求登录（HTTP ${init.status}）：检查令牌 / 请求头；需要浏览器授权（OAuth）的服务器这里用不了。` };
    }
    if (!init.ok) return { ok: false, ms: Date.now() - start, tools: [], message: `HTTP ${init.status}：${(await init.text()).slice(0, 200)}` };
    const session = init.headers.get('mcp-session-id');
    const first = await readRpc(init);
    if (!first || first.error) return { ok: false, ms: Date.now() - start, tools: [], message: `握手失败：${first?.error?.message || '不是 MCP 的回应（也可能是旧的 SSE 服务器）'}` };
    const serverName = (first.result?.serverInfo as { name?: string } | undefined)?.name;
    const withSession = { ...base, ...(session ? { 'mcp-session-id': session } : {}), 'mcp-protocol-version': PROTOCOL };
    await fetch(url, { method: 'POST', headers: withSession, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), signal: ac.signal }).catch(() => undefined);
    const list = await fetch(url, { method: 'POST', headers: withSession, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }), signal: ac.signal });
    const reply = await readRpc(list);
    const tools = ((reply?.result?.tools as Array<{ name?: string }>) || []).map((t) => String(t.name || '')).filter(Boolean);
    return { ok: true, ms: Date.now() - start, tools, serverName, message: summarize(tools, serverName, Date.now() - start) };
  } catch (err) {
    const msg = ac.signal.aborted ? `${Math.round(timeoutMs / 1000)} 秒内没有回应` : err instanceof Error ? err.message : String(err);
    return { ok: false, ms: Date.now() - start, tools: [], message: `连不上：${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

export function probePlugin(plugin: WorkbenchPlugin, cwd: string): Promise<McpProbeResult> {
  if (plugin.kind === 'mcp_http') {
    if (plugin.transport === 'sse') {
      return Promise.resolve({ ok: true, ms: 0, tools: [], message: '这是 SSE 传输的服务器：这里不做握手测试，Claude 能用，Codex 不支持。' });
    }
    return probeHttp(plugin.url || '', plugin.headers || {});
  }
  return probeStdio(plugin.command || '', plugin.args || [], { cwd, env: plugin.env });
}
