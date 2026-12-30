import type { WorkflowRun, WorkflowEdgeConfig } from '../shared/types.js';

type Run = Pick<WorkflowRun, 'status' | 'nodes'>;
export type RouteState = 'idle' | 'passed' | 'live' | 'approval' | 'failed' | 'next' | 'inactive';

export function routeState(run: Run | null | undefined, edge: WorkflowEdgeConfig): RouteState {
  if (!run || run.status === 'idle') return 'idle';
  const from = run.nodes[edge.source];
  const to = run.nodes[edge.target];
  const branch = edge.sourceHandle === 'true' || edge.sourceHandle === 'false';
  if (from?.status === 'skipped' || to?.status === 'skipped') return 'inactive';
  if (branch && from?.branchResult !== edge.sourceHandle) return from?.branchResult ? 'inactive' : 'idle';

  const active = run.status === 'running' || run.status === 'waiting_approval';
  if (from?.status === 'completed') {
    if (to?.status === 'completed') return 'passed';
    if (to?.status === 'failed') return 'failed';
    if (active && to?.status === 'running') return 'live';
    if (active && to?.status === 'waiting_approval') return 'approval';
  }
  if (active && (from?.status === 'waiting_approval' || from?.status === 'running')
    && (!to || to.status === 'idle')) return 'next';
  return 'idle';
}

// A merge is only next when no other unfinished stage stands in the way.
export function nextSteps(run: Run | null | undefined, edges: WorkflowEdgeConfig[]) {
  const next = new Set<string>();
  if (!run || (run.status !== 'running' && run.status !== 'waiting_approval')) return next;
  const blocked = new Set<string>();
  // Mirror the engine: at least one incoming conditional branch must match.
  const conditional = new Set<string>();
  const matched = new Set<string>();
  for (const edge of edges) {
    if (edge.sourceHandle === 'true' || edge.sourceHandle === 'false') {
      conditional.add(edge.target);
      if (run.nodes[edge.source]?.branchResult === edge.sourceHandle) matched.add(edge.target);
    }
    const state = routeState(run, edge);
    if (state === 'next') next.add(edge.target);
    else if (state !== 'inactive' && run.nodes[edge.source]?.status !== 'completed') blocked.add(edge.target);
  }
  for (const id of conditional) if (!matched.has(id)) next.delete(id);
  for (const id of blocked) next.delete(id);
  return next;
}
