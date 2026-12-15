// Live progress from the coding CLIs: the reply text as it is written and each tool step (files read
// and changed, commands run). Claude: `--output-format stream-json --verbose --include-partial-messages`.
// Codex: `codex exec --json`. Each parser takes one JSON line at a time and reports what changed.
import path from 'node:path';
import type { LiveStep } from '../shared/types.js';
import { runtimeText } from './runtimeConsole.js';

export interface LiveUpdate {
  /** text to append to the reply so far */
  textDelta?: string;
  /** the reply so far, replaced (a whole message arrived) */
  text?: string;
  /** a step that started or changed (matched by id) */
  step?: LiveStep;
}

const DETAIL_MAX = 1500;
const clip = (s: string, n = DETAIL_MAX) => (s.length > n ? `${s.slice(0, n)}\n…（后面省略 ${s.length - n} 字）` : s);
const oneLine = (s: string, n = 90) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const now = () => new Date().toISOString();

/** Paths relative to the working folder read better; anything outside stays absolute. */
function shortPath(p: string, cwd?: string): string {
  if (!p) return '';
  if (cwd) {
    const rel = path.relative(cwd, p);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.replace(/\\/g, '/');
  }
  return p.replace(/\\/g, '/');
}

/** A small before / after view of an edit: the first lines removed and added. */
function editPreview(oldStr: string, newStr: string): string {
  const take = (s: string, sign: string) =>
    s
      .split('\n')
      .slice(0, 8)
      .map((l) => `${sign} ${l}`)
      .join('\n');
  return clip(`${oldStr ? `${take(oldStr, '-')}\n` : ''}${take(newStr, '+')}`, 1200);
}

type ToolInput = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** What a Claude tool call does, in words. */
export function describeClaudeTool(name: string, input: ToolInput, cwd?: string): Pick<LiveStep, 'kind' | 'title' | 'detail' | 'command'> {
  const file = shortPath(str(input.file_path) || str(input.notebook_path) || str(input.path), cwd);
  switch (name) {
    case 'Read':
      return { kind: 'read', title: `读取 ${file}` };
    case 'Edit':
      return { kind: 'edit', title: `修改 ${file}`, detail: editPreview(str(input.old_string), str(input.new_string)) };
    case 'MultiEdit': {
      const edits = Array.isArray(input.edits) ? (input.edits as ToolInput[]) : [];
      return {
        kind: 'edit',
        title: `修改 ${file}（${edits.length} 处）`,
        detail: edits.slice(0, 3).map((e) => editPreview(str(e.old_string), str(e.new_string))).join('\n…\n'),
      };
    }
    case 'Write':
      return { kind: 'edit', title: `写入 ${file}`, detail: clip(str(input.content), 600) };
    case 'NotebookEdit':
      return { kind: 'edit', title: `修改笔记本 ${file}` };
    case 'Bash': {
      const command = runtimeText(str(input.command));
      return { kind: 'command', title: `运行 ${oneLine(command)}`, command, detail: runtimeText(str(input.description)) || undefined };
    }
    case 'Glob':
      return { kind: 'search', title: `查找文件 ${str(input.pattern)}` };
    case 'Grep':
      return { kind: 'search', title: `搜索 ${oneLine(str(input.pattern), 60)}${str(input.path) ? ` · ${shortPath(str(input.path), cwd)}` : ''}` };
    case 'WebFetch':
      return { kind: 'web', title: `打开网页 ${oneLine(str(input.url), 80)}` };
    case 'WebSearch':
      return { kind: 'web', title: `搜索网页 ${oneLine(str(input.query), 60)}` };
    case 'TodoWrite': {
      const todos = Array.isArray(input.todos) ? (input.todos as ToolInput[]) : [];
      return {
        kind: 'plan',
        title: `更新计划（${todos.filter((t) => t.status === 'completed').length}/${todos.length} 完成）`,
        detail: todos.map((t) => `${t.status === 'completed' ? '☑' : t.status === 'in_progress' ? '▶' : '☐'} ${str(t.content)}`).join('\n'),
      };
    }
    case 'Agent':
    case 'Task':
      return { kind: 'agent', title: `子代理：${oneLine(str(input.description) || str(input.subagent_type) || '分头处理', 60)}` };
    default:
      if (name.startsWith('mcp__')) {
        const [, server, ...tool] = name.split('__');
        if (server === 'shared_browser') return describeBrowserTool(tool.join('__'), input);
        return { kind: 'mcp', title: `调用 MCP ${server} · ${tool.join('__')}` };
      }
      return { kind: 'other', title: `使用工具 ${name}` };
  }
}

/** The shared browser's tools, in words (both Claude and Codex name them the same way). */
export function describeBrowserTool(tool: string, input: ToolInput): Pick<LiveStep, 'kind' | 'title' | 'detail'> {
  switch (tool) {
    case 'browser_open':
      return { kind: 'web', title: `浏览器：打开 ${oneLine(str(input.url), 80)}` };
    case 'browser_snapshot':
      return { kind: 'web', title: '浏览器：查看页面' };
    case 'browser_click':
      return { kind: 'web', title: `浏览器：点击 ${str(input.ref)}` };
    case 'browser_type':
      return { kind: 'web', title: `浏览器：输入「${oneLine(str(input.text), 40)}」${input.submit === true ? '并回车' : ''}` };
    case 'browser_press':
      return { kind: 'web', title: `浏览器：按下 ${str(input.key)}` };
    case 'browser_scroll':
      return { kind: 'web', title: `浏览器：${Number(input.dy) < 0 ? '向上' : '向下'}滚动` };
    case 'browser_back':
      return { kind: 'web', title: '浏览器：后退' };
    case 'browser_screenshot':
      return { kind: 'web', title: '浏览器：截图' };
    default:
      return { kind: 'web', title: `浏览器：${tool}` };
  }
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === 'object' && 'text' in c ? str((c as { text?: unknown }).text) : ''))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

interface ClaudeLine {
  type?: string;
  parent_tool_use_id?: string | null;
  event?: { type?: string; delta?: { type?: string; text?: string } };
  message?: { content?: Array<{ type?: string; id?: string; name?: string; input?: ToolInput; text?: string; tool_use_id?: string; content?: unknown; is_error?: boolean }> };
}

/** Claude stream-json, line by line. Only the main agent's text counts as the reply; subagents show as steps. */
export class ClaudeLiveParser {
  private steps = new Map<string, LiveStep>();
  private sawDelta = false;
  constructor(private cwd?: string) {}

  feed(line: string): LiveUpdate[] {
    const l = line.trim();
    if (!l.startsWith('{')) return [];
    let ev: ClaudeLine;
    try {
      ev = JSON.parse(l) as ClaudeLine;
    } catch {
      return [];
    }
    const out: LiveUpdate[] = [];
    const main = !ev.parent_tool_use_id;
    if (ev.type === 'stream_event' && main) {
      const d = ev.event?.delta;
      if (ev.event?.type === 'content_block_delta' && d?.type === 'text_delta' && d.text) {
        this.sawDelta = true;
        out.push({ textDelta: d.text });
      }
      if (ev.event?.type === 'message_start' && this.sawDelta) {
        // a new assistant turn after tool calls: keep paragraphs apart
        out.push({ textDelta: '\n\n' });
      }
      return out;
    }
    for (const block of ev.message?.content || []) {
      if (ev.type === 'assistant' && block.type === 'tool_use' && block.id && block.name) {
        const step: LiveStep = { id: block.id, ...describeClaudeTool(block.name, block.input || {}, this.cwd), status: 'running', at: now() };
        if (!main) step.title = `（子代理）${step.title}`;
        this.steps.set(block.id, step);
        out.push({ step });
      } else if (ev.type === 'assistant' && block.type === 'text' && block.text && main && !this.sawDelta) {
        // without partial messages, whole text blocks arrive at once
        out.push({ textDelta: block.text });
      } else if (ev.type === 'user' && block.type === 'tool_result' && block.tool_use_id) {
        const step = this.steps.get(block.tool_use_id);
        if (!step) continue;
        const result = resultText(block.content);
        const done: LiveStep = {
          ...step,
          status: block.is_error ? 'error' : 'done',
          // keep the edit preview; for commands and errors show what came back
          detail: step.kind === 'edit' && !block.is_error ? step.detail : clip(step.kind === 'command' ? runtimeText(result) : result) || step.detail,
        };
        if (step.kind === 'read' || step.kind === 'search') done.detail = block.is_error ? clip(result) : undefined;
        // a screenshot's result is only a pointer to an image file
        if (step.title === '浏览器：截图') done.detail = block.is_error ? clip(result) : undefined;
        this.steps.set(step.id, done);
        out.push({ step: done });
      }
    }
    return out;
  }
}

interface CodexItem {
  id?: string;
  type?: string;
  text?: string;
  command?: string;
  aggregated_output?: string;
  exit_code?: number | null;
  status?: string;
  changes?: Array<{ path?: string; kind?: string }>;
  server?: string;
  tool?: string;
  query?: string;
  items?: Array<{ text?: string; completed?: boolean }>;
  message?: string;
}

export interface CodexTotals {
  /** the last agent message: the reply */
  reply: string;
  usage?: { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number };
  error?: string;
}

const CHANGE_KIND: Record<string, string> = { add: '新建', update: '修改', delete: '删除' };

/** Codex runs commands through a shell (`pwsh -Command "…"`, `bash -lc '…'`): show the command itself. */
export function unwrapShell(command: string): string {
  const m =
    command.match(/^\s*(?:"[^"]*(?:pwsh|powershell)(?:\.exe)?"|\S*(?:pwsh|powershell)(?:\.exe)?)\s+(?:-NoProfile\s+)?-Command\s+([\s\S]+)$/i) ||
    command.match(/^\s*\S*(?:bash|zsh|sh)\s+-l?c\s+([\s\S]+)$/) ||
    command.match(/^\s*\S*cmd(?:\.exe)?\s+\/[cC]\s+([\s\S]+)$/);
  if (!m) return command;
  let inner = m[1].trim();
  const q = inner[0];
  if ((q === '"' || q === "'") && inner.endsWith(q)) inner = inner.slice(1, -1);
  return inner.replace(/\\"/g, '"');
}

/** `codex exec --json`, line by line. */
export class CodexLiveParser {
  readonly totals: CodexTotals = { reply: '' };
  private replies: string[] = [];
  private notices = new Set<string>();
  constructor(private cwd?: string) {}

  feed(line: string): LiveUpdate[] {
    const l = line.trim();
    if (!l.startsWith('{')) return [];
    let ev: { type?: string; item?: CodexItem; usage?: CodexTotals['usage']; error?: { message?: string }; message?: string };
    try {
      ev = JSON.parse(l);
    } catch {
      return [];
    }
    if (ev.type === 'turn.completed') {
      this.totals.usage = ev.usage;
      return [];
    }
    if (ev.type === 'turn.failed' || ev.type === 'error') {
      this.totals.error = ev.error?.message || ev.message || '执行失败';
      return [];
    }
    const item = ev.item;
    if (!item || !item.id || !ev.type?.startsWith('item.')) return [];
    const finished = ev.type === 'item.completed';
    switch (item.type) {
      case 'agent_message': {
        if (!finished || !item.text) return [];
        this.replies.push(item.text);
        // the reply is the last message, as in Codex's plain output; earlier ones were progress notes,
        // shown live while it works
        this.totals.reply = item.text;
        return [{ text: this.replies.join('\n\n') }];
      }
      case 'reasoning':
        if (!finished || !item.text) return [];
        return [{ step: { id: item.id, kind: 'think', title: `思考：${oneLine(item.text, 50)}`, detail: clip(item.text, 800), status: 'done', at: now() } }];
      case 'command_execution': {
        const command = runtimeText(unwrapShell(item.command || ''));
        const failed = finished && (item.status === 'failed' || (typeof item.exit_code === 'number' && item.exit_code !== 0));
        return [{
          step: {
            id: item.id,
            kind: 'command',
            title: `运行 ${oneLine(command)}`,
            command,
            detail: item.aggregated_output ? clip(runtimeText(item.aggregated_output)) : undefined,
            status: !finished ? 'running' : failed ? 'error' : 'done',
            at: now(),
          },
        }];
      }
      case 'file_change': {
        const changes = item.changes || [];
        const one = changes.length === 1 ? changes[0] : undefined;
        return [{
          step: {
            id: item.id,
            kind: 'edit',
            title: one ? `${CHANGE_KIND[one.kind || ''] || '修改'} ${shortPath(one.path || '', this.cwd)}` : `修改 ${changes.length} 个文件`,
            detail: changes.length > 1 ? changes.map((c) => `${CHANGE_KIND[c.kind || ''] || '修改'} ${shortPath(c.path || '', this.cwd)}`).join('\n') : undefined,
            status: !finished ? 'running' : item.status === 'failed' ? 'error' : 'done',
            at: now(),
          },
        }];
      }
      case 'mcp_tool_call': {
        const status: LiveStep['status'] = !finished ? 'running' : item.status === 'failed' ? 'error' : 'done';
        if (item.server === 'shared_browser') {
          const args = (item as { arguments?: ToolInput }).arguments || {};
          return [{ step: { id: item.id, ...describeBrowserTool(item.tool || '', args), status, at: now() } }];
        }
        return [{ step: { id: item.id, kind: 'mcp', title: `调用 MCP ${item.server || ''} · ${item.tool || ''}`, status, at: now() } }];
      }
      case 'web_search':
        return [{ step: { id: item.id, kind: 'web', title: `搜索网页 ${oneLine(item.query || '', 60)}`, status: finished ? 'done' : 'running', at: now() } }];
      case 'todo_list': {
        const items = item.items || [];
        return [{
          step: {
            id: item.id,
            kind: 'plan',
            title: `更新计划（${items.filter((t) => t.completed).length}/${items.length} 完成）`,
            detail: items.map((t) => `${t.completed ? '☑' : '☐'} ${t.text || ''}`).join('\n'),
            status: 'done',
            at: now(),
          },
        }];
      }
      case 'error': {
        // these are notices such as config warnings; a real failure arrives as turn.failed / error
        const title = `提示：${oneLine(item.message || '', 80)}`;
        if (this.notices.has(title)) return [];
        this.notices.add(title);
        return [{ step: { id: item.id, kind: 'other', title, detail: item.message, status: 'done', at: now() } }];
      }
      default:
        return [];
    }
  }
}

/** Feed chunks of stdout, get whole lines. */
export class LineSplitter {
  private buf = '';
  push(chunk: string): string[] {
    this.buf += chunk;
    const lines = this.buf.split(/\r?\n/);
    this.buf = lines.pop() ?? '';
    return lines;
  }
  flush(): string[] {
    const rest = this.buf;
    this.buf = '';
    return rest.trim() ? [rest] : [];
  }
}
