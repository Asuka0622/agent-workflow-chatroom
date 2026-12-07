import { useEffect, useRef, useState } from 'react';
import type { PreflightReport, WorkflowDefinition } from '../shared/types';
import { api } from './api';

export interface WorkflowPreflightScope {
  workflow: WorkflowDefinition;
  repoPath: string;
  roomId: string | undefined;
}

interface WorkflowPreflightView {
  scope: WorkflowPreflightScope;
  busy?: 'quick' | 'live';
  report?: PreflightReport;
  error?: string;
}

export function isSameWorkflowCanvas(
  left: WorkflowPreflightScope | null | undefined,
  right: WorkflowPreflightScope | null | undefined,
): boolean {
  return Boolean(left && right && left.workflow.id === right.workflow.id &&
    left.repoPath === right.repoPath && left.roomId === right.roomId);
}

function isSameSnapshot(
  left: WorkflowPreflightScope | null | undefined,
  right: WorkflowPreflightScope | null | undefined,
): boolean {
  return left?.workflow === right?.workflow && isSameWorkflowCanvas(left, right);
}

export function useWorkflowPreflight(workflow: WorkflowDefinition | null, repoPath: string, roomId: string | undefined) {
  const scope = workflow ? { workflow, repoPath, roomId } : null;
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const [state, setState] = useState<WorkflowPreflightView | null>(null);
  const request = useRef<{ scope: WorkflowPreflightScope; controller: AbortController } | null>(null);

  const isCurrent = (target: WorkflowPreflightScope) => isSameSnapshot(target, latestScope.current);

  useEffect(() => {
    // A check started for a just-saved canvas can already belong to the new scope.
    const pending = request.current;
    if (pending && !isSameSnapshot(pending.scope, latestScope.current)) {
      pending.controller.abort();
      request.current = null;
    }
    setState((previous) => isSameSnapshot(previous?.scope, latestScope.current) ? previous : null);
  }, [workflow, repoPath, roomId]);

  useEffect(() => () => request.current?.controller.abort(), []);

  const close = () => {
    request.current?.controller.abort();
    request.current = null;
    setState(null);
  };

  const run = async (live: boolean, target = latestScope.current) => {
    if (!target || !isSameWorkflowCanvas(target, latestScope.current)) return undefined;
    if (isSameSnapshot(request.current?.scope, target)) return undefined;
    request.current?.controller.abort();
    const controller = new AbortController();
    request.current = { scope: target, controller };
    setState({ scope: target, busy: live ? 'live' : 'quick' });
    try {
      const { report } = await api.preflightWorkflow({
        workflow: target.workflow,
        repoPath: target.repoPath,
        live,
      }, controller.signal);
      if (controller.signal.aborted || !isCurrent(target)) return undefined;
      setState({ scope: target, report });
      return report;
    } catch (err) {
      if (controller.signal.aborted || !isCurrent(target)) return undefined;
      setState({ scope: target, error: err instanceof Error ? err.message : String(err) });
      return null;
    } finally {
      if (request.current?.controller === controller) request.current = null;
    }
  };

  const view = isSameSnapshot(state?.scope, scope) ? state : null;
  return { scope, view, run, close, isCurrent };
}
