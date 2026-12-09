import type { WorkflowDefinition, WorkflowNodeConfig } from './types.js';

/**
 * Group non-input workflow nodes into topological execution waves (stages).
 * Nodes in the same wave have the same depth and execute in parallel.
 */
export function groupWorkflowStages(nodes: WorkflowNodeConfig[]): WorkflowNodeConfig[][] {
  const stepNodes = nodes.filter((n) => n.kind !== 'human_input');
  if (stepNodes.length === 0) return [];
  const byId = new Map(stepNodes.map((n) => [n.id, n]));
  const depthMemo = new Map<string, number>();

  const getDepth = (id: string, stack = new Set<string>()): number => {
    const cached = depthMemo.get(id);
    if (cached !== undefined) return cached;
    if (stack.has(id)) return 0;
    const node = byId.get(id);
    if (!node) return 0;
    stack.add(id);
    let maxDep = -1;
    for (const dep of node.dependsOn || []) {
      if (byId.has(dep)) {
        maxDep = Math.max(maxDep, getDepth(dep, stack));
      }
    }
    stack.delete(id);
    const depth = maxDep + 1;
    depthMemo.set(id, depth);
    return depth;
  };

  const buckets = new Map<number, WorkflowNodeConfig[]>();
  for (const node of stepNodes) {
    const d = getDepth(node.id);
    const list = buckets.get(d);
    if (list) list.push(node);
    else buckets.set(d, [node]);
  }
  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, list]) => list);
}

/**
 * Remove a non-root node cleanly from a workflow DAG:
 * - Never removes `human_input`.
 * - For each downstream node that depended on the deleted node:
 *   - If it still has other remaining upstream dependencies (e.g. sibling parallel branches),
 *     simply drop the deleted nodeId without injecting redundant shortcut edges.
 *   - If removing the deleted node would orphan the downstream node (0 remaining deps),
 *     bridge it to the deleted node's upstream dependencies (`bridgeDeps`).
 */
export function deleteWorkflowNodeClean(
  workflow: WorkflowDefinition,
  nodeId: string,
): { nextNodes: WorkflowNodeConfig[]; removed: WorkflowNodeConfig } | null {
  const target = workflow.nodes.find((n) => n.id === nodeId);
  if (!target || target.kind === 'human_input') return null;

  const validIds = new Set(workflow.nodes.filter((n) => n.id !== nodeId).map((n) => n.id));
  const bridgeDeps = (target.dependsOn || []).filter((d) => validIds.has(d));

  const nextNodes = workflow.nodes
    .filter((n) => n.id !== nodeId)
    .map((n) => {
      if (!(n.dependsOn || []).includes(nodeId)) return n;
      const remaining = (n.dependsOn || []).filter((d) => d !== nodeId && validIds.has(d));
      const nextDeps = remaining.length > 0 ? remaining : bridgeDeps;
      return { ...n, dependsOn: Array.from(new Set(nextDeps)) };
    });

  return { nextNodes, removed: target };
}

/**
 * Insert a parallel sibling branch alongside `anchorNodeId`:
 * - Shares `anchor.dependsOn` so both run in the same execution wave.
 * - Any downstream node currently depending on `anchorNodeId` automatically depends on `newNode.id` too.
 */
export function insertParallelBranchClean(
  workflow: WorkflowDefinition,
  anchorNodeId: string,
  newNode: WorkflowNodeConfig,
): WorkflowNodeConfig[] {
  const updatedExisting = workflow.nodes.map((n) => {
    if ((n.dependsOn || []).includes(anchorNodeId) && !(n.dependsOn || []).includes(newNode.id)) {
      return { ...n, dependsOn: [...(n.dependsOn || []), newNode.id] };
    }
    return n;
  });
  return [...updatedExisting, newNode];
}
