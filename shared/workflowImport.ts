/**
 * Importing a workflow someone else made: read pasted text or a file, say exactly what is wrong when it
 * cannot be used, and find the members it refers to that this machine does not have, so the user can map
 * them to their own. Pure functions, shared by the canvas and the tests.
 */
import type { NodeKind, WorkflowDefinition, WorkflowNodeConfig } from './types.js';
import { hasWorkflowCycle } from './workflowGraph.js';

const KINDS: NodeKind[] = [
  'human_input',
  'human_gate',
  'llm',
  'shell',
  'review_loop',
  'condition',
  'consensus',
  'debate',
  'file_read',
  'file_write',
  'http',
  'delay',
];
const LANES = new Set(['human', 'claude', 'gemini', 'codex', 'release']);
/** member fields a node can point at */
const MEMBER_FIELDS = ['providerId', 'fixProviderId', 'fallbackProviderId'] as const;
/** providerId values that are not members */
const NOT_MEMBERS = new Set(['', 'human', 'system', 'auto']);

export type ImportResult =
  | { ok: true; workflow: WorkflowDefinition; warnings: string[] }
  | { ok: false; error: string };

/**
 * Index of the first syntax error in `t` (-1 if none). Newer V8 messages often omit the position,
 * so walk the text with a minimal JSON grammar to find it.
 */
function jsonErrorIndex(t: string): number {
  let i = 0;
  const fail = (): never => {
    throw i;
  };
  const ws = () => {
    while (i < t.length && ' \t\n\r'.includes(t[i])) i++;
  };
  const str = () => {
    i++;
    while (i < t.length && t[i] !== '"') {
      if (t[i] === '\n') fail();
      if (t[i] === '\\') i++;
      i++;
    }
    if (i >= t.length) fail();
    i++;
  };
  const lit = (word: string) => {
    if (t.startsWith(word, i)) i += word.length;
    else fail();
  };
  const num = () => {
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(t.slice(i));
    if (!m) fail();
    i += m![0].length;
  };
  const value = (): void => {
    ws();
    const c = t[i];
    if (c === '{') {
      i++;
      ws();
      if (t[i] === '}') {
        i++;
        return;
      }
      for (;;) {
        ws();
        if (t[i] !== '"') fail();
        str();
        ws();
        if (t[i] !== ':') fail();
        i++;
        value();
        ws();
        if (t[i] === ',') {
          i++;
          continue;
        }
        if (t[i] === '}') {
          i++;
          return;
        }
        fail();
      }
    }
    if (c === '[') {
      i++;
      ws();
      if (t[i] === ']') {
        i++;
        return;
      }
      for (;;) {
        value();
        ws();
        if (t[i] === ',') {
          i++;
          continue;
        }
        if (t[i] === ']') {
          i++;
          return;
        }
        fail();
      }
    }
    if (c === '"') return str();
    if (c === 't') return lit('true');
    if (c === 'f') return lit('false');
    if (c === 'n') return lit('null');
    num();
  };
  try {
    value();
    ws();
    return i < t.length ? i : -1;
  } catch (at) {
    return typeof at === 'number' ? at : -1;
  }
}

/** Line and column of a JSON.parse error. */
function jsonErrorWhere(text: string, message: string): string {
  const lc = message.match(/line (\d+) column (\d+)/i);
  if (lc) return `第 ${lc[1]} 行第 ${lc[2]} 个字符附近`;
  const pos = message.match(/position (\d+)/i);
  const at = pos ? Number(pos[1]) : jsonErrorIndex(text);
  if (at < 0) return '';
  const before = text.slice(0, at);
  const line = before.split('\n').length;
  const col = before.length - before.lastIndexOf('\n');
  return `第 ${line} 行第 ${col} 个字符附近`;
}

/** Pasted text often arrives wrapped in a markdown code fence (copied from a chat or a README). */
function stripFence(text: string): string {
  const m = text.trim().match(/^```[a-zA-Z]*\s*\n([\s\S]*?)\n?```\s*$/);
  return m ? m[1] : text.trim();
}

/** Parse, validate and tidy a workflow from pasted JSON or a file's text. */
export function parseWorkflowImport(raw: string, fallbackName = '导入的工作流'): ImportResult {
  const text = stripFence(raw || '');
  if (!text) return { ok: false, error: '内容是空的：请粘贴工作流 JSON，或选一个 .json 文件。' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    const where = jsonErrorWhere(text, err instanceof Error ? err.message : '');
    return {
      ok: false,
      error: `不是有效的 JSON${where ? `：${where}有格式错误` : ''}。常见原因：复制不完整、多了或少了逗号、引号不是英文引号。`,
    };
  }
  const obj = data as Record<string, unknown>;
  // accepted shapes: a workflow, a template ({ workflow }), or an export of several templates ({ templates: [...] })
  const candidate = (
    Array.isArray(obj?.nodes)
      ? obj
      : Array.isArray((obj?.workflow as Record<string, unknown> | undefined)?.nodes)
        ? obj.workflow
        : Array.isArray(obj?.templates) && (obj.templates as Array<{ workflow?: unknown }>)[0]?.workflow
          ? (obj.templates as Array<{ workflow: unknown }>)[0].workflow
          : null
  ) as (Partial<WorkflowDefinition> & Record<string, unknown>) | null;
  if (!candidate || !Array.isArray(candidate.nodes)) {
    return { ok: false, error: '这不是工作流文件：里面没有 nodes（节点列表）。请导入从本应用「导出」得到的 JSON。' };
  }
  const rawNodes = candidate.nodes;
  if (rawNodes.length === 0) return { ok: false, error: '这个工作流里没有任何节点。' };

  const warnings: string[] = [];
  const seen = new Set<string>();
  const nodes: WorkflowNodeConfig[] = [];
  for (let i = 0; i < rawNodes.length; i++) {
    const n = rawNodes[i] as Partial<WorkflowNodeConfig> | null;
    const label = `第 ${i + 1} 个节点`;
    if (!n || typeof n !== 'object') return { ok: false, error: `${label}不是对象。` };
    const id = typeof n.id === 'string' ? n.id.trim() : '';
    if (!id) return { ok: false, error: `${label}缺少 id。` };
    if (seen.has(id)) return { ok: false, error: `节点 id「${id}」重复了，每个节点的 id 必须不同。` };
    seen.add(id);
    if (!KINDS.includes(n.kind as NodeKind)) {
      return {
        ok: false,
        error: `节点「${n.title || id}」的类型「${String(n.kind ?? '（空）')}」本应用不认识。可用类型：${KINDS.join('、')}。`,
      };
    }
    nodes.push({
      ...(n as WorkflowNodeConfig),
      id,
      title: typeof n.title === 'string' && n.title.trim() ? n.title : id,
      lane: LANES.has(n.lane as string) ? (n.lane as WorkflowNodeConfig['lane']) : n.kind === 'human_input' || n.kind === 'human_gate' ? 'human' : 'claude',
      providerId: typeof n.providerId === 'string' ? n.providerId : '',
      dependsOn: Array.isArray(n.dependsOn) ? n.dependsOn.filter((d): d is string => typeof d === 'string') : [],
      position:
        n.position && Number.isFinite(n.position.x) && Number.isFinite(n.position.y)
          ? n.position
          : { x: (i % 3) * 300, y: Math.floor(i / 3) * 180 },
    });
  }
  // links to nodes that are not in the file
  for (const node of nodes) {
    const missing = node.dependsOn.filter((d) => !seen.has(d));
    if (missing.length) {
      node.dependsOn = node.dependsOn.filter((d) => seen.has(d));
      warnings.push(`节点「${node.title}」连向不存在的节点（${missing.join('、')}），这些连线已去掉。`);
    }
  }
  if (hasWorkflowCycle(nodes)) {
    return { ok: false, error: '节点的依赖关系形成了循环。请断开循环中的连线后再导入。' };
  }
  if (!nodes.some((n) => n.kind === 'human_input' && n.enabled !== false)) {
    warnings.push('没有启用的「需求输入」节点：流程仍可运行，但无法通过此节点向下游传递需求。');
  }
  const edges = Array.isArray(candidate.edges)
    ? (candidate.edges as WorkflowDefinition['edges']).filter(
        (e) => e && seen.has(e.source) && seen.has(e.target),
      )
    : [];

  const name = typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name.trim().slice(0, 60) : fallbackName;
  return {
    ok: true,
    workflow: {
      ...(candidate as WorkflowDefinition),
      id: `wf_imp_${Date.now().toString(36)}`,
      name,
      description: typeof candidate.description === 'string' ? candidate.description : '',
      nodes,
      edges,
    },
    warnings,
  };
}

/** Members the workflow points at, with how many nodes use each. */
export function memberRefs(wf: WorkflowDefinition): Array<{ id: string; nodes: string[] }> {
  const refs = new Map<string, string[]>();
  for (const node of wf.nodes) {
    for (const field of MEMBER_FIELDS) {
      const id = (node[field] as string | undefined) || '';
      if (NOT_MEMBERS.has(id)) continue;
      const list = refs.get(id) || [];
      if (!list.includes(node.title)) list.push(node.title);
      refs.set(id, list);
    }
  }
  return [...refs.entries()].map(([id, nodes]) => ({ id, nodes }));
}

export interface MemberOption {
  id: string;
  shortName?: string;
  name?: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9一-龥]+/g, '');

/**
 * Best guess for one of the user's members standing in for `ref`: the same id, an exact name, otherwise
 * the member whose id / name contains the most words of the ref (claude-sonnet → "Claude Sonnet 5.5",
 * gpt-5 → a member called GPT…). '' = leave it on auto.
 */
export function guessMember(ref: string, members: MemberOption[]): string {
  if (members.some((m) => m.id === ref)) return ref;
  const r = norm(ref);
  if (!r) return '';
  const names = members.map((m) => ({ id: m.id, keys: [m.id, m.shortName || '', m.name || ''].map(norm).filter(Boolean) }));
  const exact = names.find((m) => m.keys.some((k) => k === r));
  if (exact) return exact.id;
  const words = ref
    .toLowerCase()
    .split(/[^a-z0-9一-龥]+/)
    .filter((w) => w.length >= 2);
  let best = '';
  let bestScore = 0;
  for (const m of names) {
    const hay = m.keys.join(' ');
    const score = words.filter((w) => hay.includes(w)).length;
    if (score > bestScore) {
      best = m.id;
      bestScore = score;
    }
  }
  return best;
}

/** Replace member ids according to `map` (old id → new id, '' = auto). */
export function applyMemberMap(wf: WorkflowDefinition, map: Record<string, string>): WorkflowDefinition {
  return {
    ...wf,
    nodes: wf.nodes.map((node) => {
      const next = { ...node };
      for (const field of MEMBER_FIELDS) {
        const id = node[field] as string | undefined;
        if (id && id in map) (next as Record<string, unknown>)[field] = map[id] || (field === 'providerId' ? '' : undefined);
      }
      return next;
    }),
  };
}
