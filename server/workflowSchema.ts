/**
 * Shape check for workflow definitions coming from the page or from a model. The engine assumes
 * node ids are unique strings, edges point at existing nodes and numbers are numbers; saving such
 * data unchecked used to break a run only much later, with a 500 from deep inside the scheduler.
 */
import type { WorkflowDefinition, WorkflowEdgeConfig, WorkflowNodeConfig } from '../shared/types.js';
import { HttpError } from './httpErrors.js';
import { assertSafeFileName } from './fileNames.js';

const NODE_KINDS = new Set([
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
]);
const LANES = new Set(['human', 'claude', 'gemini', 'codex', 'release']);
const MAX_NODES = 200;
const MAX_EDGES = 500;

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
function fail(message: string): never {
  throw new HttpError(message, 400);
}

function checkNode(raw: unknown, index: number, ids: Set<string>): WorkflowNodeConfig {
  if (!isObject(raw)) fail(`第 ${index + 1} 个节点不是对象`);
  const id = raw.id;
  if (typeof id !== 'string' || !id.trim()) fail(`第 ${index + 1} 个节点缺少 id`);
  // node ids become artifact file names (${id}.md), so they must be usable as file names
  assertSafeFileName(id, '节点 id');
  if (ids.has(id)) fail(`节点 id 重复：${id}`);
  ids.add(id);
  if (raw.title !== undefined && typeof raw.title !== 'string') fail(`节点 ${id} 的 title 必须是字符串`);
  if (typeof raw.kind !== 'string' || !NODE_KINDS.has(raw.kind)) fail(`节点 ${id} 的 kind 不受支持：${String(raw.kind)}`);
  if (raw.lane !== undefined && (typeof raw.lane !== 'string' || !LANES.has(raw.lane))) {
    fail(`节点 ${id} 的 lane 不受支持：${String(raw.lane)}`);
  }
  if (raw.providerId !== undefined && typeof raw.providerId !== 'string') fail(`节点 ${id} 的 providerId 必须是字符串`);
  if (raw.dependsOn !== undefined) {
    if (!Array.isArray(raw.dependsOn) || raw.dependsOn.some((d: unknown) => typeof d !== 'string')) {
      fail(`节点 ${id} 的 dependsOn 必须是字符串数组`);
    }
  }
  for (const key of ['maxRounds', 'delaySeconds', 'retries', 'width'] as const) {
    const value = raw[key];
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
      fail(`节点 ${id} 的 ${key} 必须是非负数字`);
    }
  }
  if (raw.position !== undefined) {
    const pos = raw.position;
    if (!isObject(pos) || typeof pos.x !== 'number' || typeof pos.y !== 'number' || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
      fail(`节点 ${id} 的 position 必须是 { x: 数字, y: 数字 }`);
    }
  }
  return raw as unknown as WorkflowNodeConfig;
}

function checkEdge(raw: unknown, index: number, ids: Set<string>): WorkflowEdgeConfig {
  if (!isObject(raw)) fail(`第 ${index + 1} 条连线不是对象`);
  const { source, target } = raw;
  if (typeof source !== 'string' || typeof target !== 'string') fail(`第 ${index + 1} 条连线缺少 source / target`);
  if (!ids.has(source)) fail(`连线引用了不存在的起点节点：${source}`);
  if (!ids.has(target)) fail(`连线引用了不存在的终点节点：${target}`);
  if (raw.id !== undefined && typeof raw.id !== 'string') fail(`第 ${index + 1} 条连线的 id 必须是字符串`);
  return raw as unknown as WorkflowEdgeConfig;
}

/** Returns the workflow when it is usable, otherwise throws a 400 HttpError with a readable reason. */
export function assertWorkflow(input: unknown): WorkflowDefinition {
  if (!isObject(input)) fail('工作流必须是 JSON 对象');
  if (!Array.isArray(input.nodes) || input.nodes.length === 0) fail('工作流至少需要一个阶段节点');
  if (input.nodes.length > MAX_NODES) fail(`工作流节点不能超过 ${MAX_NODES} 个`);
  if (input.edges !== undefined && !Array.isArray(input.edges)) fail('工作流的 edges 必须是数组');
  const edges = (input.edges as unknown[] | undefined) || [];
  if (edges.length > MAX_EDGES) fail(`工作流连线不能超过 ${MAX_EDGES} 条`);
  for (const key of ['id', 'name', 'description'] as const) {
    if (input[key] !== undefined && typeof input[key] !== 'string') fail(`工作流的 ${key} 必须是字符串`);
  }
  if (input.maxParallelModels !== undefined) {
    const cap = input.maxParallelModels;
    if (typeof cap !== 'number' || !Number.isFinite(cap) || cap < 0) fail('maxParallelModels 必须是非负数字');
  }

  const ids = new Set<string>();
  const nodes = input.nodes.map((node: unknown, index: number) => checkNode(node, index, ids));
  const checkedEdges = edges.map((edge: unknown, index: number) => checkEdge(edge, index, ids));
  return { ...(input as unknown as WorkflowDefinition), nodes, edges: checkedEdges };
}
