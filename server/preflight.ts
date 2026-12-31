import { defaultWorkspaceDir } from './defaultWorkspace.js';
/**
 * Pre-run check of a workflow ("can every step reach its member?"). The free check looks at what is known
 * without calling any model: does the member exist, is its command installed, is the API key filled in,
 * is the external agent online and on standby, is the subscription window used up, are shell / file /
 * http / condition steps filled in properly. The live check also sends each member one tiny prompt.
 */
import {isLoopbackApi} from '../shared/providerModels.js';
import fs from 'node:fs';
import path from 'node:path';
import type {
  PreflightLevel,
  PreflightMember,
  PreflightNode,
  PreflightReport,
  ProviderConfig,
  WorkflowDefinition,
  WorkflowNodeConfig,
} from '../shared/types.js';
import { hasWorkflowCycle } from '../shared/workflowGraph.js';
import { agentHub } from './agentHub.js';
import { isApiProvider, testProviderConnection } from './apiRunner.js';
import { checkSingleCommand, runProviderCli } from './cliRunner.js';
import { loadMemberUsage, loadProviders, recordMemberUsage } from './store.js';
import { gitTopLevel } from './worktrees.js';

const MODEL_KINDS = new Set(['llm', 'review_loop', 'consensus', 'debate']);
const rank: Record<PreflightLevel, number> = { ok: 0, warn: 1, error: 2 };
const worst = (levels: PreflightLevel[]): PreflightLevel =>
  levels.reduce<PreflightLevel>((a, b) => (rank[b] > rank[a] ? b : a), 'ok');

interface Ref {
  /** '' = auto */
  memberId: string;
  model?: string;
  role: string;
}

/** Who a step relies on: main member, the second member of review / debate steps, the fallback. */
function refsOf(node: WorkflowNodeConfig, fallbackId?: string): Ref[] {
  const refs: Ref[] = [{ memberId: node.providerId || '', model: node.kind === 'llm' ? node.model || undefined : undefined, role: '主成员' }];
  if (node.kind === 'review_loop') refs.push({ memberId: node.fixProviderId || 'claude', role: '修复成员' });
  if (node.kind === 'debate') refs.push({ memberId: node.fixProviderId || '', role: '反方' });
  if (fallbackId) refs.push({ memberId: fallbackId, role: '备用成员' });
  return refs;
}

/** What the engine does with an empty member: first online external agent, else the first model-pool member. */
function autoPick(providers: ProviderConfig[]): string {
  return agentHub.listAgents().find((a) => a.online)?.id || providers[0]?.id || '';
}

async function checkMember(
  memberId: string,
  model: string | undefined,
  providers: ProviderConfig[],
): Promise<Omit<PreflightMember, 'key'>> {
  const base = { memberId, model };
  const agent = agentHub.getAgent(memberId);
  if (agent) {
    const name = agent.name;
    if (/^(doubao|deepseek)-web-/.test(memberId)) {
      return { ...base,name,kind:'agent',level:agent.online?'ok':'error',
        summary:agent.online?'网页扩展已连接，仅支持群聊文本':'网页未连接，请右键成员打开网页版' };
    }
    if (!agent.online) {
      return { ...base, name, kind: 'agent', level: 'error', issue: 'agent_offline', summary: '外部成员离线：它那边没有连着聊天室' };
    }
    const hint = agentHub.getConnectionHint(memberId);
    if (hint === 'listening') return { ...base, name, kind: 'agent', level: 'ok', summary: '在线，实时待命中' };
    if (hint === 'auto') return { ...base, name, kind: 'agent', level: 'ok', summary: '在线，有任务时自动拉起' };
    if (hint === 'reconnecting') {
      return { ...base, name, kind: 'agent', level: 'warn', issue: 'agent_reconnecting', summary: '正在重连待命，通常几十秒内恢复' };
    }
    if (hint === 'bridge') {
      return {
        ...base,
        name,
        kind: 'agent',
        level: 'warn',
        issue: 'agent_bridge',
        summary: '走文件桥接：需要它那边的监听脚本在运行，否则会一直等待接单',
      };
    }
    return {
      ...base,
      name,
      kind: 'agent',
      level: 'warn',
      issue: 'agent_not_standby',
      summary: '没有待命：轮到它时要你手动唤醒，否则会一直等待接单',
    };
  }
  const p = providers.find((x) => x.id === memberId);
  if (!p) {
    return {
      ...base,
      name: memberId,
      kind: 'missing',
      level: 'error',
      issue: 'missing_member',
      summary: '成员不存在，请在该节点重新选择成员',
    };
  }
  const name = `${p.shortName}${model ? ` · ${model}` : ''}`;
  const notes: Array<{ level: PreflightLevel; text: string; issue?: PreflightMember['issue'] }> = [];
  if (p.offline) notes.push({ level: 'warn', text: '在模型池里设为离线', issue: 'provider_offline' });
  if (p.forceMock) notes.push({ level: 'warn', text: '设为模拟，只会假装回复' });
  const quota = loadMemberUsage()[memberId]?.quota;
  if (quota && typeof quota.usedPercent === 'number' && quota.usedPercent >= 90) {
    const fresh = quota.balanceCheckedAt ? Date.now() - Date.parse(quota.balanceCheckedAt) < 5 * 3600_000 : false;
    if (fresh) notes.push({ level: quota.usedPercent >= 98 ? 'error' : 'warn', text: `订阅额度已用 ${quota.usedPercent}%`, issue: 'quota' });
  }
  if (quota && typeof quota.creditRemaining === 'number' && quota.creditRemaining <= 0) {
    notes.push({ level: 'error', text: '余额 / 积分已用完', issue: 'quota' });
  }
  if (isApiProvider(p)) {
    if (!p.apiKey?.trim() && !(p.connectionType==="openai_api" && isLoopbackApi(p.apiBaseUrl))) notes.push({ level: 'error', text: '没填 API Key', issue: 'api_config' });
    if (!(model || p.model)?.trim()) notes.push({ level: 'error', text: '没填模型名', issue: 'api_config' });
    const level = worst(notes.map((n) => n.level));
    const topIssue = notes.find((n) => n.level === level && n.issue)?.issue ?? notes.find((n) => n.issue)?.issue;
    return {
      ...base,
      name,
      kind: 'api',
      level,
      ...(topIssue ? { issue: topIssue } : {}),
      summary: notes.length ? notes.map((n) => n.text).join('；') : `API 已配置（${model || p.model}）`,
    };
  }
  const health = await checkSingleCommand(p.id, p.command);
  if (health.lookupFailed) notes.push({level:'warn',text:'无法检查本机命令，请确认访问权限'});
  else if (!health.installed) notes.push({ level: 'error', text: `本机没有找到命令「${p.command}」：没安装，或不在 PATH 里`, issue: 'cli_missing' });
  const level = worst(notes.map((n) => n.level));
  const topIssue = notes.find((n) => n.level === level && n.issue)?.issue ?? notes.find((n) => n.issue)?.issue;
  return {
    ...base,
    name,
    kind: 'cli',
    level,
    ...(topIssue ? { issue: topIssue } : {}),
    summary: notes.length ? notes.map((n) => n.text).join('；') : `命令行已安装${health.version ? `（${health.version.split('\n')[0].slice(0, 40)}）` : ''}`,
  };
}

/** One tiny real call. External agents are not called: it would show up in their own app. */
async function liveTest(
  member: PreflightMember,
  providers: ProviderConfig[],
  cwd: string,
  signal?: AbortSignal,
): Promise<PreflightMember['live']> {
  const p = providers.find((x) => x.id === member.memberId);
  if (!p) return undefined;
  const provider = member.model ? { ...p, model: member.model } : p;
  if (isApiProvider(provider)) {
    const r = await testProviderConnection(provider);
    return { ok: r.ok, ms: r.latencyMs, message: r.message.slice(0, 200) };
  }
  const start = Date.now();
  try {
    const res = await runProviderCli({ ...provider, timeoutSec: 90 }, '这是连通测试。请只回复两个字母：OK', { cwd, signal });
    if (res.usage) recordMemberUsage(p.id, res.usage);
    return { ok: true, ms: Date.now() - start, message: `连通（${((Date.now() - start) / 1000).toFixed(1)}s）：${res.output.trim().slice(0, 60)}` };
  } catch (err) {
    return { ok: false, ms: Date.now() - start, message: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
  }
}

export async function preflightWorkflow(
  wf: WorkflowDefinition,
  opts: { repoPath?: string; live?: boolean; signal?: AbortSignal } = {},
): Promise<PreflightReport> {
  const providers = loadProviders();
  const nodes = wf.nodes.filter((n) => n.enabled !== false);
  const ids = new Set(wf.nodes.map((n) => n.id));
  const workflowProblems: PreflightReport['workflowProblems'] = [];

  const repoPath = opts.repoPath?.trim() || '';
  const repoOk = Boolean(repoPath) && fs.existsSync(repoPath);
  const needsWorkspace = nodes.some(
    (n) => n.kind === 'shell' || n.kind === 'file_read' || n.kind === 'file_write' || Boolean(n.codeEdits),
  );
  if (repoPath && !repoOk) {
    workflowProblems.push({
      level: needsWorkspace ? 'error' : 'warn',
      code: 'missing_repo',
      text: needsWorkspace
        ? `工作区目录不存在：${repoPath}`
        : `工作区目录不存在（当前纯对话流程不受影响，运行时会自动回退到默认目录）：${repoPath}`,
    });
  }
  if (!nodes.some((n) => n.kind === 'human_input')) {
    workflowProblems.push({ level: 'warn', code: 'missing_input', text: '没有启用的「需求输入」节点：流程仍可运行，但无法通过此节点向下游传递需求' });
  }
  if (hasWorkflowCycle(wf.nodes)) workflowProblems.push({ level: 'error', code: 'cycle', text: '节点之间连成了环：请断开循环中的连线' });

  // members, each (member, model) pair checked once
  const auto = autoPick(providers);
  const keyOf = (r: Ref) => `${r.memberId || auto}${r.model ? `@${r.model}` : ''}`;
  const pending = new Map<string, Ref>();
  const modelSteps = new Map<string, { refs: Ref[]; canFallback: boolean; fallbackId?: string }>();
  for (const n of nodes) {
    if (!MODEL_KINDS.has(n.kind)) continue;
    const mainId = n.providerId || auto;
    const main = providers.find((p) => p.id === mainId);
    // The engine only retries ordinary LLM nodes using a model-pool member.
    const canFallback = n.kind === 'llm' && main !== undefined && !main.forceMock && !agentHub.getAgent(mainId);
    const fallbackId = canFallback && n.fallbackProviderId !== main?.id ? n.fallbackProviderId : undefined;
    const refs = refsOf(n, fallbackId);
    modelSteps.set(n.id, { refs, canFallback, fallbackId });
    for (const r of refs) pending.set(keyOf(r), { ...r, memberId: r.memberId || auto });
  }
  const members: PreflightMember[] = await Promise.all(
    [...pending.entries()].map(async ([key, r]) => ({ key, ...(await checkMember(r.memberId, r.model, providers)) })),
  );
  const byKey = new Map(members.map((m) => [m.key, m]));

  if (opts.live) {
    const cwd = repoOk ? repoPath : defaultWorkspaceDir();
    await Promise.all(
      members
        .filter((m) => (m.kind === 'cli' || m.kind === 'api') && m.level !== 'error')
        .map(async (m) => {
          m.live = await liveTest(m, providers, cwd, opts.signal);
          if (m.live && !m.live.ok) {
            m.level = 'error';
            m.issue = 'live_failed';
          }
        }),
    );
  }

  const isGit = repoOk && nodes.some((n) => n.codeEdits) ? Boolean(await gitTopLevel(repoPath)) : true;
  const out: PreflightNode[] = nodes.map((n) => {
    const problems: Array<{ level: PreflightLevel; text: string }> = [];
    const missingDeps = (n.dependsOn || []).filter((d) => !ids.has(d));
    if (missingDeps.length) problems.push({ level: 'warn', text: `连向不存在的节点：${missingDeps.join('、')}` });
    let memberKeys: string[] = [];
    let suggestFallback = false;
    const step = modelSteps.get(n.id);
    if (step) {
      const { refs, canFallback, fallbackId } = step;
      memberKeys = refs.map(keyOf);
      const fallback = fallbackId ? byKey.get(keyOf(refs[refs.length - 1])) : undefined;
      for (const [i, r] of refs.entries()) {
        const m = byKey.get(memberKeys[i]);
        if (!m || m.level === 'ok') continue;
        const who = `${r.role}「${m.name}」${r.memberId ? '' : '（自动选择）'}`;
        const live = m.live && !m.live.ok ? `真实调用失败：${m.live.message}` : m.summary;
        const recovery = i === 0 && m.level === 'error' && fallback?.level === 'ok' ? fallback : undefined;
        const level: PreflightLevel = recovery || r.role === '备用成员' ? 'warn' : m.level;
        problems.push({ level, text: `${who}：${live}${recovery ? `；会改用备用「${recovery.name}」` : ''}` });
      }
      const main = byKey.get(memberKeys[0]);
      suggestFallback = canFallback && !fallbackId && Boolean(main && main.level !== 'ok');
      if (n.codeEdits && !isGit) problems.push({ level: 'error', text: '要改代码，但工作区不是 git 仓库，没法建独立工作区' });
    } else if (n.kind === 'shell') {
      if (!n.shellCommand?.trim()) problems.push({ level: 'error', text: '没填要执行的命令' });
    } else if (n.kind === 'http') {
      try {
        const u = new URL(n.httpUrl || '');
        if (!/^https?:$/.test(u.protocol)) throw new Error('protocol');
      } catch {
        problems.push({ level: 'error', text: `网址无效：${n.httpUrl || '（空）'}` });
      }
    } else if (n.kind === 'condition') {
      if (!n.conditionPattern?.trim()) problems.push({ level: 'error', text: '没填判断条件' });
      else if (n.conditionMode === 'regex') {
        try {
          new RegExp(n.conditionPattern);
        } catch {
          problems.push({ level: 'error', text: `正则表达式写错了：${n.conditionPattern}` });
        }
      }
    } else if (n.kind === 'file_read') {
      const files = (n.filePaths || '').split(/[\n,，]/).map((f) => f.trim()).filter(Boolean);
      if (!files.length) problems.push({ level: 'error', text: '没填要读取的文件' });
      else if (repoOk) {
        const gone = files.filter((f) => !fs.existsSync(path.isAbsolute(f) ? f : path.join(repoPath, f)));
        if (gone.length) problems.push({ level: 'warn', text: `工作区里找不到：${gone.join('、')}` });
      }
    } else if (n.kind === 'file_write') {
      if (!n.targetFilePath?.trim()) problems.push({ level: 'error', text: '没填要写入的文件' });
    }
    return {
      nodeId: n.id,
      title: n.title,
      level: worst(problems.map((p) => p.level)),
      problems: problems.map((p) => p.text),
      memberKeys,
      suggestFallback: suggestFallback || undefined,
    };
  });

  return {
    checkedAt: new Date().toISOString(),
    live: Boolean(opts.live),
    level: worst([...out.map((n) => n.level), ...workflowProblems.map((p) => p.level)]),
    workflowProblems,
    nodes: out,
    members,
  };
}
