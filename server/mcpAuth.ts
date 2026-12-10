/**
 * Access token for the MCP endpoints. Without it any program on this machine (or any page that
 * manages to reach the port) can read every room's history, list members and register itself as a
 * member through POST /mcp and POST /mcp/browser.
 *
 * The token comes from RINNE_MCP_TOKEN, or from a random one generated on first use and kept in
 * <dataDir>/mcp-token.json (0600). RINNE_MCP_TOKEN=off turns the check off for trusted setups.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';

const dataDir = () => process.env.AGENT_WORKFLOW_DATA_DIR || path.resolve(process.cwd(), 'data');
const tokenFile = () => path.join(dataDir(), 'mcp-token.json');

let cached: string | null | undefined;

/** The token callers must present, or null when the check is switched off. */
export function mcpToken(): string | null {
  const env = (process.env.RINNE_MCP_TOKEN || '').trim();
  if (env) return env.toLowerCase() === 'off' ? null : env;
  if (cached !== undefined) return cached;
  try {
    const parsed = JSON.parse(fs.readFileSync(tokenFile(), 'utf8')) as { token?: unknown };
    if (typeof parsed.token === 'string' && parsed.token) {
      cached = parsed.token;
      return cached;
    }
  } catch {
    // no token yet: fall through and create one
  }
  const token = crypto.randomBytes(24).toString('hex');
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(tokenFile(), `${JSON.stringify({ token, createdAt: new Date().toISOString() }, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // a read-only data folder still works for this process: the token just is not persisted
  }
  cached = token;
  return token;
}

/** Forgets the cached token (tests that move the data folder). */
export function resetMcpTokenCache(): void {
  cached = undefined;
}

function presentedToken(req: Request): string {
  const auth = req.get('authorization') || '';
  const bearer = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (bearer) return bearer[1].trim();
  const header = req.get('x-rinne-token');
  if (header) return header.trim();
  const query = req.query?.token;
  return typeof query === 'string' ? query.trim() : '';
}

export function isMcpAuthorized(req: Request): boolean {
  const expected = mcpToken();
  if (expected === null) return true;
  const given = presentedToken(req);
  if (!given) return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const MCP_AUTH_HINT =
  'MCP 需要访问令牌：请在请求头 Authorization: Bearer <token>、X-Rinne-Token 或 URL 参数 ?token= 中带上；' +
  '令牌见「邀请 Agent」面板或 data/mcp-token.json（可用 RINNE_MCP_TOKEN 指定或设为 off 关闭校验）。';
