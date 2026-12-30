import type { WorkflowDefinition } from '../shared/types';

export type HistoryAction = 'undo' | 'redo';
export interface WorkflowHistory {
  past: WorkflowDefinition[];
  present: WorkflowDefinition | null;
  future: WorkflowDefinition[];
}

export const newHistory = (present: WorkflowDefinition | null): WorkflowHistory =>
  ({ past: [], present, future: [] });

// Workflow edits replace nodes and edges immutably, so snapshots can share unchanged data.
export function editHistory(state: WorkflowHistory, next: WorkflowDefinition): WorkflowHistory {
  const { past, present } = state;
  if (!present || present.id !== next.id) return newHistory(next);
  if (JSON.stringify(present) === JSON.stringify(next)) return state;
  return { past: [...past.slice(-49), present], present: next, future: [] };
}

export function moveHistory(state: WorkflowHistory, action: HistoryAction): WorkflowHistory {
  const { past, present, future } = state;
  if (!present) return state;
  if (action === 'undo') {
    if (!past.length) return state;
    return { past: past.slice(0, -1), present: past[past.length - 1], future: [...future, present] };
  }
  if (!future.length) return state;
  return { past: [...past, present], present: future[future.length - 1], future: future.slice(0, -1) };
}
