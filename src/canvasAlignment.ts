type Point = { x: number; y: number };
type Item = {
  id: string;
  position: Point;
  measured?: { width?: number; height?: number };
  hidden?: boolean;
};
export type Guide = { axis: 'x' | 'y'; at: number; start: number; end: number };
type Match = Guide & { delta: number; distance: number };

// Compare like anchors (centres first for ties). React Flow positions use canvas units.
export function alignment(moved: Item[], nodes: Item[], zoom: number) {
  const ids = new Set(moved.map(n => n.id));
  const targets = nodes.filter(n => !ids.has(n.id) && !n.hidden && n.measured?.width && n.measured.height);
  const limit = Math.min(24, 6 / Math.max(zoom, 0.08));
  const best: Partial<Record<'x' | 'y', Match>> = {};
  for (const node of moved) {
    if (!node.measured?.width || !node.measured.height) continue;
    const size = { width: node.measured.width, height: node.measured.height };
    for (const target of targets) {
      for (const axis of ['x', 'y'] as const) {
        const other = axis === 'x' ? 'y' : 'x';
        const along = axis === 'x' ? 'width' : 'height';
        const across = axis === 'x' ? 'height' : 'width';
        const a = node.position[other], b = target.position[other];
        const distance = Math.abs(a - b);
        for (const factor of [0.5, 0, 1]) {
          const at = target.position[axis] + target.measured![along]! * factor;
          const delta = at - (node.position[axis] + size[along] * factor);
          const prev = best[axis];
          if (Math.abs(delta) > limit || (prev && (Math.abs(delta) > Math.abs(prev.delta) ||
            (Math.abs(delta) === Math.abs(prev.delta) && distance >= prev.distance)))) continue;
          best[axis] = { axis, at, delta, distance, start: Math.min(a, b) - 12,
            end: Math.max(a + size[across], b + target.measured![across]!) + 12 };
        }
      }
    }
  }
  return { dx: best.x?.delta, dy: best.y?.delta, guides: Object.values(best) as Guide[] };
}
