// The shared browser: a web page panel inside the desktop app that the user and the members use together.
// The desktop shell registers a driver (electron/browserView.ts); members reach it as an MCP server at
// /mcp/browser, which every Claude / Codex member gets automatically while the desktop app runs. The user
// can pause members at any time and take over.
import { EventEmitter } from 'node:events';
import type { JsonRpcRequest, JsonRpcResponse } from './mcpServer.js';
import type { McpServerSpec } from './mcpAttach.js';
import { mcpToken } from './mcpAuth.js';

export interface BrowserElement {
  ref: string;
  role: string;
  name: string;
}

export interface BrowserSnapshot {
  url: string;
  title: string;
  /** visible text of the page, trimmed */
  text: string;
  /** things that can be clicked or typed into, each with a ref for browser_click / browser_type */
  elements: BrowserElement[];
}

/** What the desktop shell provides. Every call works on the one page shown in the panel. */
export interface BrowserDriver {
  open(url: string): Promise<void>;
  snapshot(): Promise<BrowserSnapshot>;
  /** returns what was clicked, e.g. 'button "登录"' */
  click(ref: string): Promise<string>;
  type(ref: string, text: string, submit: boolean): Promise<string>;
  press(key: string): Promise<void>;
  scroll(dy: number): Promise<void>;
  back(): Promise<void>;
  /** PNG */
  screenshot(): Promise<Buffer>;
  state(): { url: string; title: string; loading: boolean };
  /** show the panel so the user sees what is happening */
  reveal(): void;
}

export interface BrowserActivity {
  actor: string;
  action: string;
  at: string;
}

let driver: BrowserDriver | null = null;
let paused = false;
let baseUrl = '';
const recent: BrowserActivity[] = [];

/** 'activity' (BrowserActivity) and 'paused' (boolean) */
export const browserEvents = new EventEmitter();

export function registerBrowserDriver(d: BrowserDriver | null): void {
  driver = d;
}

export function browserAvailable(): boolean {
  return driver !== null;
}

/** The address members reach the MCP server at (set once the server listens). */
export function setBrowserEndpoint(url: string): void {
  baseUrl = url.replace(/\/$/, '');
}

export function setBrowserPaused(p: boolean): void {
  paused = p;
  browserEvents.emit('paused', p);
}

export function browserStatus() {
  return { available: browserAvailable(), paused, recent: recent.slice(-10) };
}

/** The MCP server entry given to a CLI member, named so the page can say who is acting. */
export function sharedBrowserSpec(memberName: string): McpServerSpec | null {
  if (!driver || !baseUrl) return null;
  const token = mcpToken();
  return {
    key: 'shared_browser',
    name: '共用浏览器',
    kind: 'mcp_http',
    transport: 'http',
    url: `${baseUrl}/mcp/browser?member=${encodeURIComponent(memberName || '成员')}`,
    // the endpoint is token protected, so hand the member the token with the config
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  };
}

export const BROWSER_TOOLS = [
  {
    name: 'browser_open',
    description: 'Open a web page in the shared browser panel the user is watching. http(s) only.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'browser_snapshot',
    description:
      'Read the current page: URL, title, visible text, and the clickable / typeable elements, each with a ref (e.g. e12) to pass to browser_click or browser_type. Call it again after the page changes.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_click',
    description: 'Click an element by its ref from the latest browser_snapshot.',
    inputSchema: { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'] },
  },
  {
    name: 'browser_type',
    description: 'Type text into an input by its ref (replacing what is there). submit=true presses Enter afterwards.',
    inputSchema: {
      type: 'object',
      properties: { ref: { type: 'string' }, text: { type: 'string' }, submit: { type: 'boolean' } },
      required: ['ref', 'text'],
    },
  },
  {
    name: 'browser_press',
    description: 'Press one key on the page, e.g. Enter, Escape, Tab, ArrowDown.',
    inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
  },
  {
    name: 'browser_scroll',
    description: 'Scroll the page by a number of pixels (positive = down).',
    inputSchema: { type: 'object', properties: { dy: { type: 'number' } }, required: ['dy'] },
  },
  {
    name: 'browser_back',
    description: 'Go back to the previous page.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_screenshot',
    description: 'Take a screenshot of what the panel shows now.',
    inputSchema: { type: 'object', properties: {} },
  },
];

type ToolResult = { content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>; isError?: boolean };

const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError } : {}) });

function record(actor: string, action: string): void {
  const a = { actor, action, at: new Date().toISOString() };
  recent.push(a);
  if (recent.length > 50) recent.shift();
  browserEvents.emit('activity', a);
}

/**
 * An address the panel may open: http(s) only. "localhost:5173" and bare host names get a scheme;
 * anything with another scheme (javascript:, file:, data:…) is refused. Returns '' when refused.
 */
export function normalizeUrl(input: string): string {
  let url = input.trim();
  if (!url) return '';
  const scheme = url.match(/^([a-z][a-z0-9+.-]*):(?!\d)/i)?.[1]?.toLowerCase();
  if (scheme && scheme !== 'http' && scheme !== 'https') return '';
  if (!scheme) url = /^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(url) ? `http://${url}` : `https://${url}`;
  return /^https?:\/\/[^\s/]+[^\s]*$/i.test(url) ? url : '';
}

export function formatSnapshot(s: BrowserSnapshot): string {
  const els = s.elements.map((e) => `[${e.ref}] ${e.role}${e.name ? ` "${e.name}"` : ''}`).join('\n');
  return `URL: ${s.url}\n标题: ${s.title}\n\n可操作的元素（用 ref 点击或输入）:\n${els || '（没有）'}\n\n页面文字:\n${s.text}`;
}

/** Run one browser tool for a member. */
export async function callBrowserTool(name: string, args: Record<string, unknown>, actor: string): Promise<ToolResult> {
  if (!driver) {
    return text('共用浏览器只在桌面版里可用，现在没有打开。可以请用户打开桌面版，或改用插件页里的 Playwright 浏览器。', true);
  }
  if (paused) {
    return text('用户正在接手共用浏览器，成员的浏览器操作已暂停。请先在回复里说明你需要做什么，等用户恢复后再操作。', true);
  }
  const d = driver;
  const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : '');
  try {
    d.reveal();
    switch (name) {
      case 'browser_open': {
        const url = normalizeUrl(str('url'));
        if (!url) return text(`打不开这个地址：${str('url')}（只能打开 http / https 网页）`, true);
        record(actor, `打开 ${url}`);
        await d.open(url);
        const st = d.state();
        return text(`已打开：${st.title || '(无标题)'}\n${st.url}\n接下来可以用 browser_snapshot 看页面内容。`);
      }
      case 'browser_snapshot': {
        record(actor, '查看页面');
        return text(formatSnapshot(await d.snapshot()));
      }
      case 'browser_click': {
        const what = await d.click(str('ref'));
        record(actor, `点击 ${what}`);
        return text(`已点击 ${what}。页面可能变了，需要时再 browser_snapshot。`);
      }
      case 'browser_type': {
        const what = await d.type(str('ref'), str('text'), args.submit === true);
        record(actor, `在 ${what} 输入${args.submit === true ? '并回车' : ''}`);
        return text(`已在 ${what} 输入。`);
      }
      case 'browser_press': {
        await d.press(str('key') || 'Enter');
        record(actor, `按下 ${str('key') || 'Enter'}`);
        return text('已按下。');
      }
      case 'browser_scroll': {
        const dy = Number(args.dy) || 600;
        await d.scroll(dy);
        record(actor, dy > 0 ? '向下滚动' : '向上滚动');
        return text('已滚动。');
      }
      case 'browser_back': {
        await d.back();
        record(actor, '后退');
        return text(`已后退到：${d.state().url}`);
      }
      case 'browser_screenshot': {
        const png = await d.screenshot();
        record(actor, '截图');
        if (!png.length) return text('没截到画面：桌面版窗口可能被最小化或遮挡，请让用户把窗口切到前台。', true);
        return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }, { type: 'text', text: d.state().url }] };
      }
      default:
        return text(`没有这个工具：${name}`, true);
    }
  } catch (err) {
    return text(`浏览器操作失败：${err instanceof Error ? err.message : String(err)}`, true);
  }
}

/** JSON-RPC for /mcp/browser. */
export async function handleBrowserRpc(req: JsonRpcRequest, actor: string): Promise<JsonRpcResponse | null> {
  const id = req.id !== undefined ? req.id : null;
  const method = req.method || '';
  if (method.startsWith('notifications/')) return null;
  if (method === 'initialize') {
    const v = typeof req.params?.protocolVersion === 'string' ? req.params.protocolVersion : '2025-03-26';
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: v,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'rinne-shared-browser', version: '1.0.0' },
        instructions:
          'The shared browser panel in the RINNE RELAY desktop app. The user watches the same page and can pause you at any time. Use browser_open, then browser_snapshot to get element refs, then browser_click / browser_type. Ask the user before submitting forms that pay, delete or send anything.',
      },
    };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: BROWSER_TOOLS } };
  if (method === 'tools/call') {
    const name = String(req.params?.name || '');
    const args = req.params?.arguments && typeof req.params.arguments === 'object' ? (req.params.arguments as Record<string, unknown>) : {};
    return { jsonrpc: '2.0', id, result: await callBrowserTool(name, args, actor) };
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}
