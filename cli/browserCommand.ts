// `chatroom browser …`: the shared browser panel of the desktop app, for agents that join from their own
// client (WorkBuddy, Cursor…) and talk to the chatroom through this CLI. Same tools as the MCP endpoint
// /mcp/browser that Claude / Codex members get; the user sees every step and can pause members.
import fs from 'node:fs';
import path from 'node:path';

interface BrowserCtx {
  baseUrl: string;
  asJson: boolean;
  agentId?: string;
}

type ToolResult = { content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean };

export const BROWSER_HELP = `共用浏览器（桌面版右侧的网页面板，用户能看到你的每一步，并可随时接手暂停你）:
  browser open <url>             打开网页（只支持 http/https，localhost:5173 这类会自动补 http://）
  browser look                   读取当前页面：文字 + 可操作元素列表（每个带 ref，如 e12）
  browser click <ref>            点击元素
  browser type <ref> <文字>      在输入框里输入（替换原内容）[--enter 输入后回车]
  browser key <键名>             按键，如 Enter / Escape / Tab / ArrowDown
  browser scroll [像素]          滚动页面，正数向下（默认 600）
  browser back                   后退
  browser shot [--out <file>]    截图并保存为 PNG，打印保存路径
                                 [--agent <id>] 指定以哪位成员的名义操作（默认上次入群的 ID）`;

async function memberName(ctx: BrowserCtx): Promise<string> {
  if (!ctx.agentId) return '外接成员';
  try {
    const r = await fetch(`${ctx.baseUrl.replace(/\/+$/, '')}/api/agents`);
    const { agents } = (await r.json()) as { agents: Array<{ id: string; name: string }> };
    return agents.find((a) => a.id === ctx.agentId)?.name || ctx.agentId;
  } catch {
    return ctx.agentId;
  }
}

let cachedToken: string | null = null;
async function mcpToken(ctx: BrowserCtx): Promise<string> {
  if (cachedToken !== null) return cachedToken;
  try {
    const r = await fetch(`${ctx.baseUrl.replace(/\/+$/, '')}/api/mcp/token`);
    cachedToken = r.ok ? String(((await r.json()) as { token?: string | null }).token || '') : '';
  } catch {
    cachedToken = '';
  }
  return cachedToken;
}

async function callTool(ctx: BrowserCtx, actor: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const token = await mcpToken(ctx);
  const url = `${ctx.baseUrl.replace(/\/+$/, '')}/mcp/browser?member=${encodeURIComponent(actor)}${
    token ? `&token=${encodeURIComponent(token)}` : ''
  }`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
  } catch (err) {
    throw new Error(`无法连接本地聊天室服务 (${ctx.baseUrl})，请确认桌面端已启动。(${err instanceof Error ? err.message : String(err)})`);
  }
  if (res.status === 404) throw new Error('这个聊天室版本还没有共用浏览器，请更新桌面版。');
  const body = (await res.json()) as { result?: ToolResult; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message || '浏览器操作失败');
  return body.result || {};
}

const textOf = (r: ToolResult) => (r.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('\n');

/** Run `chatroom browser <sub> …`; returns the process exit code. */
export async function runBrowserCommand(
  positionals: string[],
  flags: Record<string, string | boolean>,
  ctx: BrowserCtx,
): Promise<number> {
  const sub = positionals[1];
  const arg = positionals.slice(2);
  const flag = (k: string) => (typeof flags[k] === 'string' ? (flags[k] as string) : undefined);
  const actor = await memberName(ctx);
  let name: string;
  let args: Record<string, unknown> = {};
  switch (sub) {
    case 'open':
      if (!arg[0]) throw new Error('用法：chatroom browser open <url>');
      name = 'browser_open';
      args = { url: arg[0] };
      break;
    case 'look':
    case 'snapshot':
      name = 'browser_snapshot';
      break;
    case 'click':
      if (!arg[0]) throw new Error('用法：chatroom browser click <ref>（ref 来自 chatroom browser look）');
      name = 'browser_click';
      args = { ref: arg[0] };
      break;
    case 'type':
      if (!arg[0] || arg.length < 2) throw new Error('用法：chatroom browser type <ref> <文字> [--enter]');
      name = 'browser_type';
      args = { ref: arg[0], text: arg.slice(1).join(' '), submit: flags.enter === true };
      break;
    case 'key':
    case 'press':
      name = 'browser_press';
      args = { key: arg[0] || 'Enter' };
      break;
    case 'scroll':
      name = 'browser_scroll';
      args = { dy: Number(arg[0]) || 600 };
      break;
    case 'back':
      name = 'browser_back';
      break;
    case 'shot':
    case 'screenshot':
      name = 'browser_screenshot';
      break;
    default:
      console.log(BROWSER_HELP);
      return sub ? 1 : 0;
  }

  const result = await callTool(ctx, actor, name, args);
  if (name === 'browser_screenshot' && !result.isError) {
    const img = (result.content || []).find((c) => c.type === 'image' && c.data);
    if (!img) throw new Error('没有拿到截图');
    const out = path.resolve(flag('out') || path.join(process.cwd(), `chatroom-browser-${Date.now()}.png`));
    fs.writeFileSync(out, Buffer.from(img.data!, 'base64'));
    if (ctx.asJson) console.log(JSON.stringify({ ok: true, file: out, url: textOf(result) }));
    else console.log(`截图已保存：${out}\n${textOf(result)}`);
    return 0;
  }
  if (ctx.asJson) console.log(JSON.stringify({ ok: !result.isError, text: textOf(result) }));
  else console.log(textOf(result));
  return result.isError ? 1 : 0;
}
