import type { WorkflowNodeConfig, WorkflowEdgeConfig } from '../shared/types';

type Size = { width?: number; height?: number };
type Point = { x: number; y: number };
type Box = Point & Required<Size>;
type Step = Pick<WorkflowNodeConfig, 'id' | 'dependsOn' | 'width'>;
type Link = Pick<WorkflowEdgeConfig, 'source' | 'target'> & { sourceHandle?: string | null };
const grid = 16;
const up = (n: number) => Math.ceil(n / grid) * grid;

export function computeAutoLayout(nodes: Step[], edges: Link[] = [], sizes = new Map<string, Size>()) {
  const known = new Set(nodes.map(n => n.id));
  const parents = new Map(nodes.map(n => [n.id, [...new Set(n.dependsOn)].filter(id => known.has(id))]));
  const children = new Map(nodes.map(n => [n.id, [] as string[]]));
  const depth = new Map<string, number>();
  const pending = new Map<string, number>();
  const queue: string[] = [];
  for (const [id, deps] of parents) {
    pending.set(id, deps.length);
    if (!deps.length) queue.push(id);
    for (const parent of deps) children.get(parent)!.push(id);
  }
  for (const id of queue) {
    const level = depth.get(id) ?? 0;
    for (const child of children.get(id)!) {
      depth.set(child, Math.max(depth.get(child) ?? 0, level + 1));
      const count = pending.get(child)! - 1;
      pending.set(child, count);
      if (!count) queue.push(child);
    }
  }

  const layers: Step[][] = [];
  for (const n of nodes) (layers[depth.get(n.id) ?? 0] ??= []).push(n);
  const ports = new Map(edges.map(e => [JSON.stringify([e.source, e.target]), e.sourceHandle]));
  const pos: Record<string, Point> = Object.create(null);
  const centres = new Map<string, number>();
  let y = 32;
  for (const row of layers) {
    if (!row) continue;
    // Order by upstream port centres. Keep input order for equal scores.
    const ranked = row.map(n => {
      const deps = parents.get(n.id)!;
      const score = deps.reduce((sum, parent) => {
        const port = ports.get(JSON.stringify([parent, n.id]));
        return sum + (centres.get(parent) ?? 360) + (port === 'true' ? -54 : port === 'false' ? 54 : 0);
      }, 0) / Math.max(1, deps.length);
      const width = sizes.get(n.id)?.width || n.width || 248;
      return { n, score, width, slot: up(width + 64) };
    }).sort((a, b) => a.score - b.score);
    const total = ranked.reduce((sum, n) => sum + n.slot, 0);
    let x = 360 - total / 2;
    let height = 144;
    for (const { n, width, slot } of ranked) {
      pos[n.id] = { x: Math.round((x + (slot - width) / 2) / grid) * grid, y };
      centres.set(n.id, pos[n.id].x + width / 2);
      height = Math.max(height, sizes.get(n.id)?.height ?? 0);
      x += slot;
    }
    y += up(height + 56);
  }
  return pos;
}

// Route bypass edges around intermediate rows, leaving ordinary short links untouched.
export function bypassLanes(nodes: { id: string; position: Point; measured?: Size }[], edges: (Link & { id: string })[]) {
  const boxes = new Map<string, Box>(nodes.map(n => [n.id, { ...n.position,
    width: n.measured?.width ?? 248, height: n.measured?.height ?? 144 }]));
  const lanes = new Map<string, number>();
  const occupied = new Map<number, number>();
  for (const edge of edges) {
    const a = boxes.get(edge.source), b = boxes.get(edge.target);
    if (!a || !b || b.y - a.y - a.height < 120) continue;
    const ax = a.x + a.width * (edge.sourceHandle === 'true' ? .28 : edge.sourceHandle === 'false' ? .72 : .5);
    const bx = b.x + b.width / 2;
    const mid = (a.y + a.height + b.y) / 2;
    let left = Infinity, right = -Infinity, blocked = false;
    for (const box of boxes.values()) {
      if (box.y <= a.y || box.y >= b.y) continue;
      const l = box.x - 14, r = box.x + box.width + 14;
      const top = box.y - 12, bottom = box.y + box.height + 12;
      if ((top <= mid && ax >= l && ax <= r) || (bottom >= mid && bx >= l && bx <= r) ||
        (top <= mid && bottom >= mid && Math.min(ax, bx) <= r && Math.max(ax, bx) >= l)) blocked = true;
      left = Math.min(left, box.x - 32);
      right = Math.max(right, box.x + box.width + 32);
    }
    if (!blocked) continue;
    const cost = (lane: number) => Math.abs(ax - lane) + Math.abs(bx - lane) + (occupied.get(lane) ?? 0) * 24;
    const side = cost(left) <= cost(right) ? left : right;
    const count = occupied.get(side) ?? 0;
    lanes.set(edge.id, side + (side === left ? -1 : 1) * count * 12);
    occupied.set(side, count + 1);
  }
  return lanes;
}
