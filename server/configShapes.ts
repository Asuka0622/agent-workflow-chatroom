// Stored documents may carry additional fields from newer releases. Reject broken shapes rather than
// reinitializing a user's work; only truly absent legacy workbench sections receive defaults.
import { DEFAULT_WORKBENCH } from '../shared/defaultWorkbench.js';
import type { ConnectedAgent, MemberUsageRecord, WorkbenchConfig, WorkflowPresetTemplate } from '../shared/types.js';
import { assertWorkflow } from './workflowSchema.js';

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function valid(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid stored record');
}
const identified = (v: unknown): v is Record<string, unknown> => object(v) && typeof v.id === 'string' && !!v.id.trim();
const uniqueIds = (v: Record<string, unknown>[]) => new Set(v.map(row => row.id)).size === v.length;
const nonnegative = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

export function asAgents(v: unknown): ConnectedAgent[] {
  valid(Array.isArray(v) && v.every(identified) && uniqueIds(v));
  return v as unknown as ConnectedAgent[];
}
export function asTemplates(v: unknown): WorkflowPresetTemplate[] {
  valid(Array.isArray(v) && v.every(t => identified(t) && assertWorkflow(t.workflow)) && uniqueIds(v));
  return v as unknown as WorkflowPresetTemplate[];
}
export function asWorkbench(v: unknown): WorkbenchConfig {
  valid(object(v));
  const wb = { ...v };
  for (const key of Object.keys(DEFAULT_WORKBENCH) as (keyof WorkbenchConfig)[]) {
    if (!Object.hasOwn(v, key)) wb[key] = structuredClone(DEFAULT_WORKBENCH[key]);
    else valid(Array.isArray(v[key]) && v[key].every(identified));
  }
  return wb as unknown as WorkbenchConfig;
}
export function asUsage(v: unknown): Record<string, MemberUsageRecord> {
  valid(object(v));
  // Preserve optional and forward-compatible fields; zero is a legitimate remaining balance.
  const map: Record<string, MemberUsageRecord> = Object.create(null);
  for (const [id, row] of Object.entries(v)) {
    valid(object(row) && row.memberId === id);
    for (const key of ['calls', 'inputTokens', 'outputTokens', 'totalTokens', 'exactTokens', 'estimatedTokens']) {
      valid(nonnegative(row[key]));
    }
    if (row.quota !== undefined) {
      valid(object(row.quota));
      for (const key of ['usedPercent', 'secondaryUsedPercent', 'creditRemaining', 'creditTotal', 'creditPerCall', 'tokenLimit', 'callLimit']) {
        valid(row.quota[key] === undefined || nonnegative(row.quota[key]));
      }
    }
    valid(row.totalCostUsd === undefined || nonnegative(row.totalCostUsd));
    if (row.byModel !== undefined) {
      valid(object(row.byModel) && Object.values(row.byModel).every(m => object(m) &&
        nonnegative(m.calls) && nonnegative(m.totalTokens) && (m.costUsd === undefined || nonnegative(m.costUsd))));
    }
    map[id] = row as unknown as MemberUsageRecord;
  }
  return map;
}
