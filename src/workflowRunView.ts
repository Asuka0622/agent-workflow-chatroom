import { DEFAULT_WORKFLOW } from '../shared/defaultWorkflow';
import type { WorkflowDefinition, WorkflowRun } from '../shared/types';

function workflowRouting(workflow: WorkflowDefinition): string {
  return JSON.stringify(workflow.nodes.map((node) => [
    node.id, node.kind, node.enabled !== false, node.providerId || '', node.model || '',
    node.fixProviderId || '', node.fallbackProviderId || '', node.downgradeModel || '',
  ]));
}

/** Run state belongs to the nodes and members that were actually executed. */
export function runForWorkflowCanvas(run: WorkflowRun | null, workflow: WorkflowDefinition): WorkflowRun | null {
  if (!run) return null;
  const executed = run.workflow ?? DEFAULT_WORKFLOW;
  return executed.id === workflow.id && workflowRouting(executed) === workflowRouting(workflow) ? run : null;
}
