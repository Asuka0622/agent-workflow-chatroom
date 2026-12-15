import type { WorkflowRun } from './types.js';

export interface DeliveryRevision {
  branch: string;
  base: string;
  commit: string;
}

export interface DeliveryCheck {
  revision: DeliveryRevision;
  command: string;
  status: 'passed' | 'failed';
  output: string;
  finishedAt: string;
}

export interface DeliveryApproval {
  revision: DeliveryRevision;
  actor: 'human';
  approvedAt: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
}

export function deliveryRevision(run: WorkflowRun): DeliveryRevision | undefined {
  const c = run.collab;
  return c ? { branch: c.branch, base: c.workspaceCommit, commit: c.tip } : undefined;
}

export function sameDelivery(a?: DeliveryRevision, b?: DeliveryRevision): boolean {
  return Boolean(a && b && a.branch === b.branch && a.base === b.base && a.commit === b.commit);
}

export interface RevisionPreview {
  entry: string;
  revision: DeliveryRevision;
  status: 'starting' | 'ready' | 'failed' | 'stopped';
  log: string;
  url?: string;
  readyAt?: string;
  screenshot?: { source: 'manual'; data: string; capturedAt: string };
}
