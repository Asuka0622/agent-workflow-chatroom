/** One hop only. A sibling branch sharing a parent is not a dependency. */
export function directLinks(id: string, routes: readonly { id: string; source: string; target: string }[]) {
  const neighbors = new Set<string>();
  const edges = new Set<string>();
  for (const route of routes) {
    if (route.source !== id && route.target !== id) continue;
    neighbors.add(route.source === id ? route.target : route.source);
    edges.add(route.id);
  }
  neighbors.delete(id);
  return { neighbors, edges };
}
