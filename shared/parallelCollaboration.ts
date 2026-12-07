import type { WorkflowDefinition, WorkflowNodeConfig } from './types.js';

/** Group terminal model branches that share the same inputs and conditional route. */
export function parallelCollaborationGroups(workflow: WorkflowDefinition): WorkflowNodeConfig[][] {
  const enabled = workflow.nodes.filter((node) => node.enabled !== false);
  const upstreamIds = new Set(enabled.flatMap((node) => node.dependsOn || []));
  const groups = new Map<string, WorkflowNodeConfig[]>();

  for (const node of enabled) {
    if (node.kind !== 'llm' || upstreamIds.has(node.id)) continue;

    const parents = [...new Set(node.dependsOn || [])].sort();
    const routes = workflow.edges.filter((edge) =>
      edge.target === node.id && parents.includes(edge.source) &&
      (edge.sourceHandle === 'true' || edge.sourceHandle === 'false'))
      .map((edge) => JSON.stringify([edge.source, edge.sourceHandle])).sort();
    const key = JSON.stringify([parents, routes]);
    const group = groups.get(key) ?? [];
    group.push(node);
    groups.set(key, group);
  }

  return [...groups.values()].filter((group) => group.length >= 2);
}

export function hasParallelCollaborators(branches: WorkflowNodeConfig[]): boolean {
  const ids = new Set(branches.map((node) => node.providerId?.trim() || ''));
  return !ids.has('') && ids.size >= 2;
}

/** Join the first round, give every participant the same results, then join their revisions. */
export function addParallelCollaboration(workflow: WorkflowDefinition, branchIds: string[]): WorkflowDefinition | null {
  const wanted = new Set(branchIds);
  const branches = parallelCollaborationGroups(workflow).find((group) =>
    group.length === wanted.size && group.every((node) => wanted.has(node.id)));
  if (!branches || !hasParallelCollaborators(branches)) return null;

  const branchKeys = branches.map((node) => node.id);
  const ids = new Set(workflow.nodes.map((node) => node.id));
  let nextNumber = 1;
  const nextId = () => {
    let id = `peer_review_${nextNumber++}`;
    while (ids.has(id)) id = `peer_review_${nextNumber++}`;
    ids.add(id);
    return id;
  };
  const bottom = Math.max(...workflow.nodes.map((node) => node.position?.y ?? 0));
  const left = Math.min(...branches.map((node) => node.position?.x ?? 0));
  const right = Math.max(...branches.map((node) => node.position?.x ?? 0));
  const center = Math.round((left + right) / 2);
  const spacing = 310;

  const reviews: WorkflowNodeConfig[] = branches.map((branch, index) => ({
    id: nextId(),
    title: `互审补充 · ${branch.title}`,
    subtitle: '读齐本轮分工结果，检查接口和遗漏后更新本分支',
    kind: 'llm',
    lane: branch.lane,
    enabled: true,
    providerId: branch.providerId,
    model: branch.model,
    effort: branch.effort,
    dependsOn: [...branchKeys],
    inputMode: 'full',
    promptTemplate: [
      `你负责补全「${branch.title}」这一分支的交付。`,
      '阅读下面所有分支的产出，指出与本分支有关的冲突、遗漏和可直接吸收的内容，并给出本分支完整修订稿。仍需同伴确认的事项单独列出。',
      '【任务】\n{{requirement}}',
      '【本轮所有分支的产出】\n{{previousOutput}}',
    ].join('\n\n'),
    position: { x: center + (index - (branches.length - 1) / 2) * spacing, y: bottom + 270 },
  }));

  const lead = branches[0];
  const merge: WorkflowNodeConfig = {
    id: nextId(),
    title: '协作汇总',
    subtitle: '合并各分支的修订稿并列出待确认事项',
    kind: 'llm',
    lane: 'release',
    enabled: true,
    providerId: lead.providerId,
    model: lead.model,
    effort: lead.effort,
    dependsOn: reviews.map((review) => review.id),
    inputMode: 'full',
    promptTemplate: [
      '你负责把已互审的各分支交付整理成一份共同结果。',
      '合并各成员的修订稿，统一互相依赖的部分。保留各分支的重要信息。把未解决的冲突、依据和待确认事项单独列出。',
      '【任务】\n{{requirement}}',
      '【各分支互审后的产出】\n{{previousOutput}}',
    ].join('\n\n'),
    position: { x: center, y: bottom + 540 },
  };
  const added = [...reviews, merge];
  const nodes = [...workflow.nodes, ...added];
  const edges = [...workflow.edges];
  const connected = new Set(edges.map((edge) => JSON.stringify([edge.source, edge.target])));
  for (const target of nodes) {
    for (const source of target.dependsOn || []) {
      const key = JSON.stringify([source, target.id]);
      if (!ids.has(source) || source === target.id || connected.has(key)) continue;
      edges.push({ id: `e_${source}__${target.id}`, source, target: target.id });
      connected.add(key);
    }
  }
  return { ...workflow, nodes, edges };
}
