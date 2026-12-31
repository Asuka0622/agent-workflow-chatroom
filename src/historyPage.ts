import type { ChatMessage } from '../shared/types';
export type ChatItem = { kind: 'msg'; msg: ChatMessage } | { kind: 'group'; replyTo: string; msgs: ChatMessage[] };

// Keep a group of parallel replies together. This bounds timeline groups, not messages in one group.
export const HISTORY_PAGE_SIZE = 80;
export type PageAnchor = { id: string; fallback: number };
export function indexGroups(items: readonly ChatItem[]) {
  const positions = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind === 'msg') positions.set(item.msg.id, i);
    else for (const msg of item.msgs) positions.set(msg.id, i);
  }
  return positions;
}
export function anchorAt(items: readonly ChatItem[], start: number): PageAnchor | null {
  const i = Math.min(Math.max(0, start), Math.max(0, items.length - HISTORY_PAGE_SIZE));
  const item = items[i];
  if (!item) return null;
  return { id: item.kind === 'msg' ? item.msg.id : item.msgs[0].id, fallback: i };
}
export function historyRange(length: number, positions: ReadonlyMap<string, number>, anchor: PageAnchor | null) {
  const latest = Math.max(0, length - HISTORY_PAGE_SIZE);
  const start = anchor ? Math.min(latest, Math.max(0, positions.get(anchor.id) ?? anchor.fallback)) : latest;
  return { start, end: Math.min(length, start + HISTORY_PAGE_SIZE) };
}
export function adjacentStart(start: number, direction: -1 | 1) {
  // Keep half a page on each side of the reading anchor. One row alone leaves
  // too little scrollable space to restore its viewport offset near the edge.
  return start + direction * Math.floor(HISTORY_PAGE_SIZE / 2);
}
