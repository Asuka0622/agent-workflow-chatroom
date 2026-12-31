import type { WorkflowRun } from '../shared/types';

/**
 * A send POST acknowledges acceptance; it is not guaranteed to arrive before the room's SSE updates.
 * Only reconcile snapshots of the same room. On tied/missing timestamps, preserve an observed stream
 * unless the receipt demonstrably adds the new turn without rolling back known rows.
 */
export function reconcileChatReceipt(current: WorkflowRun, receipt: WorkflowRun, streamedDuringSend: boolean): WorkflowRun {
  if (current.id !== receipt.id) return current;
  const before = Date.parse(current.updatedAt);
  const after = Date.parse(receipt.updatedAt);
  if (Number.isFinite(before) && Number.isFinite(after) && before !== after) {
    return after > before ? receipt : current;
  }
  if (!streamedDuringSend) return receipt;
  const known = current.messages ?? [];
  const received = receipt.messages ?? [];
  if (received.length <= known.length) return current;
  const byId = new Map(received.map(row => [row.id, row]));
  for (const row of known) {
    const next = byId.get(row.id);
    if (!next || (row.retracted && !next.retracted) ||
        (row.status !== 'streaming' && next.status === 'streaming') ||
        (row.status === 'streaming' && next.status === 'streaming' &&
          (row.liveText?.length ?? 0) > (next.liveText?.length ?? 0))) return current;
  }
  return receipt;
}
