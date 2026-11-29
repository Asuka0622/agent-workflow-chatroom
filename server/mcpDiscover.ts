/**
 * MCP servers already set up in other tools on this machine (Codex, Claude Code / Desktop, Cursor,
 * Gemini CLI, VS Code, Windsurf), so the user can bring them over instead of typing them again.
 * Only reads files; values stay on this machine (the API is bound to 127.0.0.1).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCodexToml, parseMcpText, type McpServerDraft } from '../shared/mcpImport.js';

export interface DiscoveredMcpSource {
  source: string;
  file: string;
  servers: McpServerDraft[];
  errors: string[];
}

function candidates(): Array<{ source: string; file: string; kind: 'toml' | 'json' | 'claude-code' | 'gemini' }> {
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const mac = process.platform === 'darwin';
  const appSupport = path.join(home, 'Library', 'Application Support');
  const list: Array<{ source: string; file: string; kind: 'toml' | 'json' | 'claude-code' | 'gemini' }> = [
    { source: 'Codex', file: path.join(process.env.CODEX_HOME || path.join(home, '.codex'), 'config.toml'), kind: 'toml' },
    { source: 'Claude Code', file: path.join(home, '.claude.json'), kind: 'claude-code' },
    {
      source: 'Claude 桌面版',
      file: process.platform === 'win32'
        ? path.join(appData, 'Claude', 'claude_desktop_config.json')
        : mac
          ? path.join(appSupport, 'Claude', 'claude_desktop_config.json')
          : path.join(home, '.config', 'Claude', 'claude_desktop_config.json'),
      kind: 'json',
    },
    { source: 'Cursor', file: path.join(home, '.cursor', 'mcp.json'), kind: 'json' },
    { source: 'Gemini CLI', file: path.join(home, '.gemini', 'settings.json'), kind: 'gemini' },
    {
      source: 'VS Code',
      file: process.platform === 'win32'
        ? path.join(appData, 'Code', 'User', 'mcp.json')
        : mac
          ? path.join(appSupport, 'Code', 'User', 'mcp.json')
          : path.join(home, '.config', 'Code', 'User', 'mcp.json'),
      kind: 'json',
    },
    { source: 'Windsurf', file: path.join(home, '.codeium', 'windsurf', 'mcp_config.json'), kind: 'json' },
  ];
  return list;
}

export function discoverLocalMcpServers(): DiscoveredMcpSource[] {
  const out: DiscoveredMcpSource[] = [];
  for (const c of candidates()) {
    let text: string;
    try {
      if (!fs.existsSync(c.file)) continue;
      text = fs.readFileSync(c.file, 'utf8').replace(/^﻿/, '');
    } catch {
      continue;
    }
    if (c.kind === 'toml') {
      const r = parseCodexToml(text);
      if (r.servers.length || !/没找到/.test(r.errors.join(''))) out.push({ source: c.source, file: c.file, ...r });
      continue;
    }
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(text);
    } catch {
      out.push({ source: c.source, file: c.file, servers: [], errors: ['配置文件不是有效的 JSON'] });
      continue;
    }
    const servers: McpServerDraft[] = [];
    const errors: string[] = [];
    const take = (map: unknown, label?: string) => {
      if (!map || typeof map !== 'object') return;
      const r = parseMcpText(JSON.stringify({ mcpServers: map }));
      for (const s of r.servers) servers.push(label ? { ...s, note: [s.note, label].filter(Boolean).join('；') } : s);
      errors.push(...r.errors);
    };
    if (c.kind === 'claude-code') {
      take(data.mcpServers);
      // project-scoped servers live under projects[<path>].mcpServers
      for (const [proj, cfg] of Object.entries((data.projects as Record<string, { mcpServers?: unknown }>) || {})) {
        take(cfg?.mcpServers, `只在项目 ${proj} 里配置`);
      }
    } else if (c.kind === 'gemini') {
      // Gemini: httpUrl = streamable HTTP, url = SSE
      const map = (data.mcpServers as Record<string, Record<string, unknown>>) || {};
      const fixed: Record<string, unknown> = {};
      for (const [n, v] of Object.entries(map)) {
        fixed[n] = v && typeof v === 'object' && v.url && !v.httpUrl && !v.type ? { ...v, type: 'sse' } : v;
      }
      take(fixed);
    } else {
      take(data.mcpServers || data.servers);
    }
    if (servers.length || errors.length) out.push({ source: c.source, file: c.file, servers, errors });
  }
  return out;
}
