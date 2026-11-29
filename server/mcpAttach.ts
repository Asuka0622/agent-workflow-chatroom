/**
 * Giving the members the MCP servers enabled on the plugin page. Claude gets a config file
 * (--mcp-config) plus permission to call those servers' tools (-p cannot ask); Codex gets
 * `-c mcp_servers.<key>…` overrides for this run only, so ~/.codex/config.toml is never touched.
 * Secrets travel as environment variables, not on the command line.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { WorkbenchPlugin } from '../shared/types.js';
import { mcpServerKey } from '../shared/mcpImport.js';

export interface McpServerSpec {
  key: string;
  name: string;
  kind: 'mcp_stdio' | 'mcp_http';
  command?: string;
  args?: string[];
  url?: string;
  transport?: 'http' | 'sse';
  env?: Record<string, string>;
  headers?: Record<string, string>;
}

/** The enabled MCP plugins, each with a unique key usable in tool names and TOML. */
export function enabledMcpSpecs(plugins: WorkbenchPlugin[]): McpServerSpec[] {
  const taken = new Set<string>();
  return plugins
    .filter((p) => p.enabled && ((p.kind === 'mcp_stdio' && p.command?.trim()) || (p.kind === 'mcp_http' && p.url?.trim())))
    .map((p) => ({
      key: mcpServerKey(p.name || p.id, taken),
      name: p.name,
      kind: p.kind as 'mcp_stdio' | 'mcp_http',
      command: p.command?.trim(),
      args: p.args || [],
      url: p.url?.trim(),
      transport: p.transport,
      env: p.env,
      headers: p.headers,
    }));
}

/**
 * On Windows, launchers like npx / uvx are .cmd shims that a program cannot start directly; Claude's
 * docs say to wrap them in `cmd /c`. A full path to an .exe, or cmd itself, is left alone.
 */
export function launchCommand(command: string, args: string[], platform = process.platform): { command: string; args: string[] } {
  if (platform !== 'win32') return { command, args };
  const lower = command.toLowerCase();
  if (lower === 'cmd' || lower.endsWith('\\cmd.exe') || /\.exe$/.test(lower)) return { command, args };
  return { command: 'cmd', args: ['/c', command, ...args] };
}

/** Claude Code's --mcp-config JSON. */
export function claudeMcpConfig(specs: McpServerSpec[], platform = process.platform): { mcpServers: Record<string, unknown> } {
  const mcpServers: Record<string, unknown> = {};
  for (const s of specs) {
    if (s.kind === 'mcp_stdio') {
      const launch = launchCommand(s.command!, s.args || [], platform);
      mcpServers[s.key] = { type: 'stdio', command: launch.command, args: launch.args, ...(s.env ? { env: s.env } : {}) };
    } else {
      mcpServers[s.key] = { type: s.transport === 'sse' ? 'sse' : 'http', url: s.url, ...(s.headers ? { headers: s.headers } : {}) };
    }
  }
  return { mcpServers };
}

/** A TOML literal string ('…' keeps backslashes, which Windows paths need). Null if it cannot be one. */
function tomlLiteral(v: string): string | null {
  return /['\r\n]/.test(v) ? null : `'${v}'`;
}

const envName = (key: string, what: string) => `RINNE_MCP_${key.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}_${what}`;

/**
 * Codex `-c` overrides for these servers. Environment values are handed over through Codex's env_vars
 * (Codex passes those variables from its own environment to the server), bearer tokens through
 * bearer_token_env_var. Codex has no SSE transport, so SSE servers are skipped and reported.
 */
export function codexMcpOverrides(
  specs: McpServerSpec[],
  platform = process.platform,
): { args: string[]; env: Record<string, string>; skipped: string[] } {
  const args: string[] = [];
  const env: Record<string, string> = {};
  const skipped: string[] = [];
  for (const s of specs) {
    const base = `mcp_servers.${s.key}`;
    const parts: string[] = [];
    let ok = true;
    if (s.kind === 'mcp_stdio') {
      const launch = launchCommand(s.command!, s.args || [], platform);
      const cmd = tomlLiteral(launch.command);
      const list = launch.args.map(tomlLiteral);
      if (!cmd || list.some((x) => x === null)) ok = false;
      else {
        parts.push(`${base}.command=${cmd}`, `${base}.args=[${list.join(',')}]`, `${base}.startup_timeout_sec=60`);
        const names = Object.keys(s.env || {});
        for (const n of names) env[n] = s.env![n];
        if (names.length) parts.push(`${base}.env_vars=[${names.map((n) => `'${n}'`).join(',')}]`);
      }
    } else if (s.transport === 'sse') {
      skipped.push(`${s.name}（Codex 不支持 SSE 传输）`);
      continue;
    } else {
      const url = tomlLiteral(s.url!);
      if (!url) ok = false;
      else {
        parts.push(`${base}.url=${url}`);
        const headers = { ...(s.headers || {}) };
        const auth = Object.keys(headers).find((h) => h.toLowerCase() === 'authorization');
        const bearer = auth ? /^Bearer\s+(.+)$/i.exec(headers[auth]) : null;
        if (bearer) {
          const name = envName(s.key, 'TOKEN');
          env[name] = bearer[1].trim();
          parts.push(`${base}.bearer_token_env_var='${name}'`);
          delete headers[auth!];
        }
        const pairs = Object.entries(headers).map(([k, v]) => {
          const val = tomlLiteral(v);
          return val ? `'${k.replace(/'/g, '')}'=${val}` : null;
        });
        if (pairs.some((x) => x === null)) ok = false;
        else if (pairs.length) parts.push(`${base}.http_headers={${pairs.join(',')}}`);
      }
    }
    if (!ok) {
      skipped.push(`${s.name}（参数里有单引号或换行，无法传给 Codex）`);
      continue;
    }
    for (const p of parts) args.push('-c', p);
  }
  return { args, env, skipped };
}

/** Write Claude's config once per distinct content (concurrent runs share it) and return the path. */
export function writeClaudeMcpConfig(dataDir: string, specs: McpServerSpec[]): string {
  const body = JSON.stringify(claudeMcpConfig(specs), null, 2);
  const hash = crypto.createHash('sha1').update(body).digest('hex').slice(0, 12);
  const dir = path.join(dataDir, 'mcp');
  const file = path.join(dir, `claude-${hash}.json`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, body, 'utf8');
    fs.renameSync(tmp, file);
  }
  return file;
}
