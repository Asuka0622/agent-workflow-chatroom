import type { WorkflowRun } from './types.js';
import { handoffView, type HandoffMode } from './handoff.js';

export const defaultModelPrompt = '{{requirement}}\n\n【前序产出】\n{{previousOutput}}';
export const defaultConsensusPrompt = `你是多模型汇总与投票裁判（当前模型：{{providerName}}）。请对比上游各路模型的输出，按「共识点 / 分歧点 / 评分对比表 / 最终采纳结论」给出客观清晰的综合结论。\n\n【用户需求】\n{{requirement}}\n\n【上游各路方案】\n{{previousOutput}}`;

export function renderTemplate(
  template: string,
  vars: {
    run: Pick<WorkflowRun, 'requirement' | 'repoPath' | 'branchName' | 'checkCommand' | 'deployCommand' | 'nodes'>;
    repoContext: string;
    gitSummary: string;
    providerName?: string;
    previousOutput?: string;
    humanFeedback?: string;
    round?: number;
    maxRounds?: number;
    reviewFeedback?: string;
    /** how {{outputs.x}} is rendered; callers that do not pass it keep full outputs */
    outputMode?: HandoffMode;
  },
): string {
  let text = template;

  // Optional conditional block {{#humanFeedback}}...{{/humanFeedback}}
  text = text.replace(
    /\{\{#humanFeedback\}\}([\s\S]*?)\{\{\/humanFeedback\}\}/g,
    (_, inner: string) => (vars.humanFeedback ? inner : ''),
  );

  text = text
    .replaceAll('{{requirement}}', vars.run.requirement)
    .replaceAll('{{repoPath}}', vars.run.repoPath)
    .replaceAll('{{branchName}}', vars.run.branchName)
    .replaceAll('{{repoContext}}', vars.repoContext)
    .replaceAll('{{gitSummary}}', vars.gitSummary)
    .replaceAll('{{providerName}}', vars.providerName || '当前模型')
    .replaceAll('{{previousOutput}}', vars.previousOutput || '（暂无前序阶段产出）')
    .replaceAll('{{checkCommand}}', vars.run.checkCommand)
    .replaceAll('{{deployCommand}}', vars.run.deployCommand)
    .replaceAll('{{humanFeedback}}', vars.humanFeedback || '')
    .replaceAll('{{round}}', String(vars.round ?? 1))
    .replaceAll('{{maxRounds}}', String(vars.maxRounds ?? 2))
    .replaceAll('{{reviewFeedback}}', vars.reviewFeedback || '');

  // Replace {{outputs.<nodeId>}}
  const refOutput = (refId: string, mode: HandoffMode) => {
    const out = vars.run.nodes[refId]?.output;
    return out ? handoffView(out, mode) || '（该节点设置为不传前序产出）' : '（前置节点暂无输出）';
  };
  text = text.replace(/\{\{outputs\.([a-zA-Z0-9_-]+)\}\}/g, (_, refId: string) =>
    refOutput(refId, vars.outputMode ?? 'full'),
  );
  // explicit forms, independent of the node's setting
  text = text.replace(/\{\{summary\.([a-zA-Z0-9_-]+)\}\}/g, (_, refId: string) => refOutput(refId, 'summary'));
  text = text.replace(/\{\{full\.([a-zA-Z0-9_-]+)\}\}/g, (_, refId: string) => refOutput(refId, 'full'));

  return text;
}
