import type { DeliveryRevision } from './deliveryEvidence.js';

export interface InlineAnchor {
  row: number;
  kind: 'file' | 'hunk' | 'addition' | 'deletion';
  file: string;
  before?: number;
  after?: number;
}

export interface InlineReviewInput { row: number; nodeId: string; text: string }
export interface InlineReviewComment extends InlineReviewInput { anchor: InlineAnchor }
export interface InlineReviewBatch {
  id: string;
  revision: DeliveryRevision;
  comments: InlineReviewComment[];
  submittedAt: string;
}

export function diffAnchors(diff: string): Map<number, InlineAnchor> {
  const anchors = new Map<number, InlineAnchor>();
  let file = '', before = 0, after = 0, left = 0, right = 0;
  diff.split('\n').forEach((line, row) => {
    if (line.startsWith('diff --git ')) {
      file = line.slice(11);
      left = right = 0;
      anchors.set(row, { row, kind: 'file', file });
      return;
    }
    if (!file || line.startsWith('…（差异过长')) return;
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h) {
      before = Number(h[1]); after = Number(h[3]); left = Number(h[2] ?? 1); right = Number(h[4] ?? 1);
      anchors.set(row, { row, kind: 'hunk', file, before, after });
    } else if (line.startsWith('+') && right > 0) {
      anchors.set(row, { row, kind: 'addition', file, after: after++ });
      right--;
    } else if (line.startsWith('-') && left > 0) {
      anchors.set(row, { row, kind: 'deletion', file, before: before++ });
      left--;
    } else if (line.startsWith(' ') && left > 0 && right > 0) {
      before++; after++; left--; right--;
    }
  });
  return anchors;
}
