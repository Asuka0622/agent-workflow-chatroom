// Who did what in a room: replies, code changes and model usage per member. Pure, so it is tested
// directly and shared by the page.
import type { WorkflowRun } from './types.js';

export type ShareKind = 'talk' | 'code' | 'cost';

export interface ShareRow {
  id: string;
  name: string;
  color: string;
  value: number;
  /** share of the total, 0–100 (rounded) */
  pct: number;
}

export interface ShareView {
  kind: ShareKind;
  rows: ShareRow[];
  total: number;
  /** code: lines added and removed; cost: dollars when members report them */
  added?: number;
  removed?: number;
  files?: number;
  costUsd?: number;
}

const USER_ID = 'human';

/** Each member's replies (and your own messages), changed lines, or tokens in this room. */
export function memberShare(run: WorkflowRun | null | undefined, kind: ShareKind): ShareView {
  const by = new Map<string, ShareRow>();
  const add = (id: string, name: string, color: string, value: number) => {
    const row = by.get(id) || { id, name, color, value: 0, pct: 0 };
    row.value += value;
    // the latest name and colour win (members can be renamed)
    row.name = name || row.name;
    row.color = color || row.color;
    by.set(id, row);
  };
  let added = 0;
  let removed = 0;
  let costUsd = 0;
  const files = new Set<string>();
  for (const m of run?.messages || []) {
    if (m.retracted || m.role === 'system') continue;
    const isUser = m.role === 'user';
    const id = isUser ? USER_ID : m.senderId;
    const name = isUser ? '你' : m.senderName;
    const color = isUser ? '#888780' : m.accentColor;
    if (kind === 'talk') {
      if (isUser || m.status === 'done') add(id, name, color, 1);
    } else if (kind === 'code') {
      const wt = m.worktree;
      if (!isUser && wt && wt.status === 'collab') {
        add(id, name, color, (wt.insertions || 0) + (wt.deletions || 0));
        added += wt.insertions || 0;
        removed += wt.deletions || 0;
        for (const f of wt.files || []) files.add(f);
      }
    } else if (!isUser && m.usage && m.usage.totalTokens > 0) {
      add(id, name, color, m.usage.totalTokens);
      costUsd += m.usage.costUsd || 0;
    }
  }
  const rows = [...by.values()].filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const total = rows.reduce((s, r) => s + r.value, 0);
  for (const r of rows) r.pct = total ? Math.round((r.value / total) * 100) : 0;
  return {
    kind,
    rows,
    total,
    ...(kind === 'code' ? { added, removed, files: files.size } : {}),
    ...(kind === 'cost' ? { costUsd } : {}),
  };
}

/** 1234 → "1.2K", 1234567 → "1.23M" */
export function compactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(Math.round(n));
}
