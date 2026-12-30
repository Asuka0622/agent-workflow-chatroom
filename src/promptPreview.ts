import { handoffView } from '../shared/handoff';
import { renderTemplate, defaultModelPrompt, defaultConsensusPrompt } from '../shared/renderTemplate';
import type { WorkflowNodeConfig, WorkflowRun } from '../shared/types';

export function previewPrompt(value: string, node: WorkflowNodeConfig, nodes: WorkflowNodeConfig[],
  run?: WorkflowRun | null, providerName?: string, english = false) {
  const pending = (key: string) => english ? '[At runtime: ' + key + ']' : '〔运行时填入 · ' + key + '〕';
  const llm = node.kind === 'llm';
  const mode = llm ? node.inputMode ?? 'auto' : 'full';
  const template = value || (llm ? defaultModelPrompt : node.kind === 'consensus' ? defaultConsensusPrompt : '');
  const previous = node.dependsOn.map(id => {
    const output = handoffView(run?.nodes[id]?.output || '', mode);
    if (!output) return '';
    return '### ' + (nodes.find(n => n.id === id)?.title || id) + '\n' + output;
  }).filter(Boolean).join('\n\n---\n\n');
  const text = renderTemplate(template, {
    run: run || {
      requirement: pending('requirement'), repoPath: pending('repoPath'), branchName: pending('branchName'),
      checkCommand: pending('checkCommand'), deployCommand: pending('deployCommand'), nodes: {},
    },
    repoContext: node.kind === 'consensus' ? '' : pending('repoContext'),
    gitSummary: node.kind === 'consensus' ? '' : pending('gitSummary'),
    providerName: providerName || pending('providerName'),
    outputMode: mode,
    previousOutput: mode === 'none' ? '（本节点设置为不接收前序产出）' : previous,
    humanFeedback: llm ? run?.nodes[node.id]?.humanFeedback || run?.nodes.user_approve?.humanFeedback : undefined,
    maxRounds: node.kind === 'review_loop' ? node.maxRounds : undefined,
  });
  const missing = mode === 'none' || !template.includes('{{previousOutput}}') ? [] :
    node.dependsOn.filter(id => !run?.nodes[id]?.output?.trim());
  const refs = [...template.matchAll(/\{\{(?:outputs|summary|full)\.([\w-]+)\}\}/g)];
  const absent = [...new Set([...missing, ...refs.map(m => m[1]).filter(id => !run?.nodes[id]?.output)])];
  return { text, absent: absent.map(id => nodes.find(n => n.id === id)?.title || id) };
}
