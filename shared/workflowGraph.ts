import type { WorkflowNodeConfig } from './types.js';

export function hasWorkflowCycle(nodes: WorkflowNodeConfig[]): boolean {
  const remaining = new Map(nodes.map((node) => [node.id, 0]));
  const downstream = new Map<string, string[]>();
  for (const node of nodes) {
    for (const dependency of node.dependsOn || []) {
      if (!remaining.has(dependency)) continue;
      remaining.set(node.id, remaining.get(node.id)! + 1);
      const next = downstream.get(dependency);
      if (next) next.push(node.id);
      else downstream.set(dependency, [node.id]);
    }
  }

  const ready = nodes.filter((node) => remaining.get(node.id) === 0).map((node) => node.id);
  for (let i = 0; i < ready.length; i++) {
    for (const id of downstream.get(ready[i]) || []) {
      const count = remaining.get(id)! - 1;
      remaining.set(id, count);
      if (count === 0) ready.push(id);
    }
  }
  return ready.length < nodes.length;
}
