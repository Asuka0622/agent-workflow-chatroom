/**
 * Codex members and "computer use". Codex reads the user's ~/.codex/config.toml, so whatever its desktop
 * app installed (computer-use, browser and chrome plugins, the node_repl runtime) is live in `codex exec`
 * too, and its tools run without asking. Unless the member allows it, every such piece is switched off for
 * that one call with `-c` overrides; the user's config file is never changed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseToml } from '../shared/mcpImport.js';

const PLUGIN_RE = /^(computer-use|unified-computer-use|browser|chrome)@|computer-use/i;
const SERVER_RE = /node_repl|cua|computer|browser/i;
const FEATURES = ['computer_use', 'browser_use', 'browser_use_external'];

/** The `-c` overrides that switch off computer / browser control, for a parsed config.toml. */
export function computerUseOverrides(config: Record<string, unknown>): string[] {
  const out: string[] = [];
  const plugins = (config.plugins || {}) as Record<string, { enabled?: boolean }>;
  for (const [key, cfg] of Object.entries(plugins)) {
    // the key goes in unquoted (that is what Codex accepts), so it must not hold a dot
    if (!PLUGIN_RE.test(key) || key.includes('.') || cfg?.enabled === false) continue;
    out.push('-c', `plugins.${key}.enabled=false`);
  }
  const servers = (config.mcp_servers || {}) as Record<string, { command?: string; enabled?: boolean }>;
  for (const [name, cfg] of Object.entries(servers)) {
    if (!/^[A-Za-z0-9_-]+$/.test(name) || cfg?.enabled === false) continue;
    if (SERVER_RE.test(name) || /cua_node/i.test(String(cfg?.command || ''))) out.push('-c', `mcp_servers.${name}.enabled=false`);
  }
  for (const f of FEATURES) out.push('-c', `features.${f}=false`);
  return out;
}

let cache: { file: string; mtime: number; args: string[] } | null = null;

/** Overrides for the user's own Codex config (re-read when the file changes). */
export function codexComputerUseOff(): string[] {
  const file = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml');
  let mtime = 0;
  try {
    mtime = fs.statSync(file).mtimeMs;
  } catch {
    return FEATURES.flatMap((f) => ['-c', `features.${f}=false`]);
  }
  if (cache && cache.file === file && cache.mtime === mtime) return cache.args;
  let args: string[];
  try {
    args = computerUseOverrides(parseToml(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')));
  } catch {
    args = FEATURES.flatMap((f) => ['-c', `features.${f}=false`]);
  }
  cache = { file, mtime, args };
  return args;
}
