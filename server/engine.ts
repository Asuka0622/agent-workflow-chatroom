import { runtimeText } from './runtimeConsole.js';
import crypto from 'node:crypto';
import { HttpError } from './httpErrors.js';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ApprovalPayload,
  ChatMessage,
  ChatRunEventType,
  ChatSendPayload,
  CreateRunPayload,
  NodeExecutionState,
  NodeWorktree,
  ProviderConfig,
  RunEvent,
  TaskMaterial,
  TokenUsage,
  WorkflowDefinition,
  WorkflowNodeConfig,
  WorkflowRun,
} from '../shared/types.js';
import { isApiProvider, runProviderApi } from './apiRunner.js';
import {
  createNodeWorktree,
  diffSnapshots,
  discardNodeWorktree,
  finalizeNodeWorktree,
  mergeNodeWorktree,
  snapshotWorkspace,
  worktreeDiff,
} from './worktrees.js';
import { hasMention, mentionTokens, removeMention } from '../shared/mentions.js';
import { isCodexSetupName, isCodexSetupProvider } from '../shared/providerModels.js';
import { diffAnchors, type InlineReviewComment } from '../shared/inlineReview.js';
import { type DeliveryRevision } from '../shared/deliveryEvidence.js';
import { applyCollab, approveCollab, assertCurrentDelivery, collabDiff, discardCollab, joinPiece, pieceDiff, readPathFor, revertPiece, startPiece } from './collab.js';
import {
  collectGitSummary,
  collectRepoContext,
  runProviderCli,
  runShellCommand,
} from './cliRunner.js';
import { agentHub } from './agentHub.js';
import { assertSafePathSegments } from './fileNames.js';
import { autoRefreshBalance } from './balance.js';
import { runMockChatReply, runMockNode } from './mockRunner.js';
import { buildGlobalWorkbenchContext } from './workbench.js';
import {
  deleteRun,
  listRuns,
  loadProviders,
  loadRun,
  loadWorkflow,
  loadWorkflowTemplates,
  loadMemberUsage,
  recordMemberUsage,
  subscriptionKeyOf,
  saveArtifact,
  saveRun,
  saveWorkflow,
} from './store.js';
import { estimateTextTokens, normalizeTokenUsage } from './tokenEstimator.js';
import { HANDOFF_INSTRUCTION, handoffView, type HandoffMode } from './handoff.js';
import type { LiveUpdate } from './liveEvents.js';
import { browserAvailable } from './sharedBrowser.js';

/**
 * For agents that join from their own client: the desktop app's shared browser, and how to reach it
 * (Claude / Codex members started by the chatroom get it as MCP tools instead).
 */
export function browserHintFor(agentId: string): string {
  if (!browserAvailable()) return '';
  return `\n\n【共用浏览器】需要看网页、点按钮、填表或截图时，可以用聊天室桌面版右侧的共用浏览器，用户能实时看到你的每一步，也可能随时接手暂停你。用法（命令行）：
chatroom browser open <网址> --agent ${agentId}
chatroom browser look --agent ${agentId}        （读页面文字和可操作元素，每个带 ref）
chatroom browser click <ref> --agent ${agentId}
chatroom browser type <ref> <文字> [--enter] --agent ${agentId}
chatroom browser shot --out <文件.png> --agent ${agentId}
如果你是通过聊天室 MCP 接入的，同名工具是 browser_open / browser_snapshot / browser_click / browser_type / browser_screenshot（参数里带 agentId）。提交付款、删除、发送这类操作前先问用户。`;
}

/**
 * Room title from the first message: drop @mentions and a leading greeting, keep the first line.
 * "@Claude 你好，帮我给订单列表加筛选" -> "帮我给订单列表加筛选"
 */
export function deriveRoomTitle(content: string): string {
  const firstLine =
    content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) || '';
  const cleaned = firstLine
    .replace(/(^|\s)@[^\s@，,。.!！?？:：]+/g, ' ')
    .replace(/^[\s，,。.!！~～]*(你好|您好|嗨|哈喽|hello|hi|hey)[\s，,。.!！~～]*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const title = Array.from(cleaned).slice(0, 24).join('');
  return title || '新协作会话';
}

/** A member that can run a model node: a configured provider or a connected external agent. */
interface NodeActor {
  id: string;
  shortName: string;
  /** model this run uses, when a node / downgrade picked one */
  model?: string;
  avatar?: string;
  accentColor: string;
  isConnectedAgent: boolean;
  provider?: ProviderConfig;
}

/** No cap unless the workflow sets one (maxParallelModels > 0). */
function modelCapOf(workflow: WorkflowDefinition): number {
  const n = Number(workflow.maxParallelModels);
  return Number.isFinite(n) && n > 0 ? Math.min(10, Math.round(n)) : Number.POSITIVE_INFINITY;
}

/** The same member running a specific model / effort (copies the provider; agents are left as they are). */
function withModel(actor: NodeActor, model?: string, effort?: ProviderConfig['thinkingLevel']): NodeActor {
  if (!actor.provider || (!model && (!effort || effort === 'default'))) return { ...actor, model: actor.provider?.model || undefined };
  const provider: ProviderConfig = {
    ...actor.provider,
    model: model || actor.provider.model,
    thinkingLevel: effort && effort !== 'default' ? effort : actor.provider.thinkingLevel,
  };
  return { ...actor, provider, model: provider.model || undefined };
}

const actorLabel = (a: NodeActor) => (a.model ? `${a.shortName} · ${a.model}` : a.shortName);

/** Node kinds that call a model (and so count against the parallel-model cap). */
function isModelKind(kind?: string): boolean {
  return kind === 'llm' || kind === 'consensus' || kind === 'debate' || kind === 'review_loop';
}

function initializeWorkflowNodes(
  workflow: WorkflowDefinition,
  requirement: string,
  now: string,
  shouldStart: boolean,
): { nodes: WorkflowRun['nodes']; inputNodeId?: string } {
  const inputNodeId = shouldStart
    ? workflow.nodes.find((node) => node.kind === 'human_input' && node.enabled !== false)?.id
    : undefined;
  const nodes = Object.fromEntries(workflow.nodes.map((node): [string, NodeExecutionState] => [
    node.id,
    { nodeId: node.id, controlId: crypto.randomUUID(), status: 'idle', output: '', logs: [] },
  ]));
  if (inputNodeId) {
    nodes[inputNodeId] = {
      nodeId: inputNodeId,
      status: 'completed',
      startedAt: now,
      finishedAt: now,
      durationMs: 0,
      output: requirement,
      logs: [`需求已提交：${requirement.slice(0, 120)}`],
      providerUsed: '我',
    };
  }
  return { nodes, inputNodeId };
}

/** Is this a quota / rate-limit problem, a problem retrying cannot fix, or worth another try? */
export function classifyModelFailure(err: unknown): 'quota' | 'fatal' | 'transient' {
  const m = err instanceof Error ? err.message : String(err);
  if (/\b429\b|\b529\b|rate.?limit|usage limit|limit reached|quota|too many requests|overloaded|resource.?exhausted|insufficient.?(balance|credit|quota)|余额不足|额度/i.test(m)) {
    return 'quota';
  }
  if (/ENOENT|无法启动|不是内部或外部命令|is not recognized|command not found|未登录|not logged in|please log ?in|\blogin\b|unauthori[sz]ed|\b401\b|\b403\b|invalid api key|api key|no longer supported|not a trusted|trusted directory/i.test(m)) {
    return 'fatal';
  }
  return 'transient';
}

/** Official subscription window already (almost) used up, per the last live reading in the last 5 hours. */
function subscriptionUsedUp(memberId: string): number | null {
  const q = loadMemberUsage()[memberId]?.quota;
  if (!q || q.balanceSource !== 'api' || typeof q.usedPercent !== 'number' || q.usedPercent < 98) return null;
  const checked = q.balanceCheckedAt ? Date.parse(q.balanceCheckedAt) : 0;
  return Date.now() - checked < 5 * 60 * 60 * 1000 ? q.usedPercent : null;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('用户手动终止了当前工作流'));
      return;
    }
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error('用户手动终止了当前工作流'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** One line for the chat history when a reply changed files, so the next member knows where they are. */
function chatChangeNote(m: ChatMessage): string {
  const wt = m.worktree;
  if (wt && wt.filesChanged > 0) {
    const where =
      wt.status === 'collab'
        ? '已并入本会话的协作分支，后面的成员都在这个基础上继续'
        : wt.status === 'reverted'
          ? '已被用户从协作分支撤回'
          : wt.status === 'collab_conflict'
            ? `和协作分支上别人的改动冲突，单独留在分支 ${wt.branch} 上`
            : wt.status === 'merged'
              ? '已合并进工作区'
              : wt.status === 'discarded'
                ? '已被用户丢弃'
                : wt.status === 'conflict'
                  ? '合并有冲突，还在分支上'
                  : `还在分支 ${wt.branch} 上，没有合并进工作区，路径 ${wt.cwd}`;
    return `\n（这条回复改了 ${wt.filesChanged} 个文件：${wt.files.slice(0, 10).join('、')}；${where}）`;
  }
  if (m.workspaceChanges?.length) {
    return `\n（这条回复期间工作区里有 ${m.workspaceChanges.length} 个文件被直接改动：${m.workspaceChanges.slice(0, 10).join('、')}）`;
  }
  return '';
}

export class WorkflowEngine extends EventEmitter {
  private runs = new Map<string, WorkflowRun>();
  private aborters = new Map<string, Set<AbortController>>();
  private nodeAborters = new WeakMap<NodeExecutionState, AbortController>();
  private messageAborters = new Map<string, AbortController>();
  private activePromises = new Map<string, Promise<void>>();
  private chatDispatchStarts = new Map<string, Promise<void>>();
  /** One member at a time edits files in a room, each starting from the previous one's result */
  private editLocks = new Map<string, Promise<void>>();
  /** The aborter of each chat turn, by the user message that started it (for retracting) */
  private turnAborters = new Map<string, AbortController>();

  private acquireEditLock(runId: string): { waiting: boolean; ready: Promise<void>; release: () => void } {
    const previous = this.editLocks.get(runId);
    let release!: () => void;
    const mine = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = (previous || Promise.resolve()).then(() => mine);
    this.editLocks.set(runId, tail);
    void tail.then(() => {
      if (this.editLocks.get(runId) === tail) this.editLocks.delete(runId);
    });
    return { waiting: Boolean(previous), ready: previous || Promise.resolve(), release };
  }

  /** What other members changed recently (files + a short diff), so a member notices before it works. */
  private async othersChangesNote(run: WorkflowRun, actorId: string): Promise<string> {
    if (run.collab?.status !== 'active') return '';
    const msgs = run.messages || [];
    let lastOwn = -1;
    msgs.forEach((m, i) => {
      if (m.role === 'assistant' && m.senderId === actorId && m.status === 'done') lastOwn = i;
    });
    const pieces = msgs
      .filter((m, i) => i > lastOwn && m.role === 'assistant' && m.senderId !== actorId && !m.retracted && m.worktree?.status === 'collab')
      .slice(-3);
    if (!pieces.length) return '';
    const parts: string[] = [];
    for (const m of pieces) {
      const diff = await pieceDiff(m.worktree!, 2500);
      parts.push(`- ${m.senderName} 改了 ${m.worktree!.files.slice(0, 8).join('、')}${diff ? `\n\`\`\`diff\n${diff}\n\`\`\`` : ''}`);
    }
    return `\n\n【你上次回复之后，其他成员改过的代码（已在协作分支上）】\n${parts.join('\n')}\n动手前先看一下这些改动，别把别人刚改好的地方改回去。`;
  }

  private reserveChatDispatch(memberId: string) {
    const previous = this.chatDispatchStarts.get(memberId) ?? Promise.resolve();
    let release!: () => void;
    const started = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.then(() => started);
    this.chatDispatchStarts.set(memberId, tail);
    void tail.then(() => {
      if (this.chatDispatchStarts.get(memberId) === tail) this.chatDispatchStarts.delete(memberId);
    });
    return { previous, release };
  }

  private registerAborter(runId: string, aborter: AbortController): void {
    let set = this.aborters.get(runId);
    if (!set) {
      set = new Set();
      this.aborters.set(runId, set);
    }
    set.add(aborter);
  }

  private unregisterAborter(runId: string, aborter: AbortController): void {
    const set = this.aborters.get(runId);
    if (!set) return;
    set.delete(aborter);
    if (set.size === 0) this.aborters.delete(runId);
  }

  private abortAllForRun(runId: string): void {
    const set = this.aborters.get(runId);
    if (set) {
      for (const a of Array.from(set)) {
        try {
          a.abort();
        } catch {
          // ignore
        }
      }
      this.aborters.delete(runId);
    }
  }

  private promoteMessageToActualOrder(run: WorkflowRun, msg: ChatMessage): void {
    msg.createdAt = new Date().toISOString();
    const idx = run.messages.indexOf(msg);
    if (idx >= 0) {
      run.messages.splice(idx, 1);
    }
    let insertAt = run.messages.length;
    while (insertAt > 0 && run.messages[insertAt - 1].status === 'streaming') {
      insertAt -= 1;
    }
    run.messages.splice(insertAt, 0, msg);
  }

  getRun(runId: string): WorkflowRun | null {
    const cached = this.runs.get(runId);
    if (cached) {
      if (!Array.isArray(cached.messages)) cached.messages = [];
      if (!Array.isArray(cached.materials)) cached.materials = [];
      return cached;
    }
    const disk = loadRun(runId);
    if (disk) {
      if (!Array.isArray(disk.messages)) disk.messages = [];
      if (!Array.isArray(disk.materials)) disk.materials = [];
      // Clean up orphaned streaming messages from before a server restart
      let cleaned = false;
      for (const m of disk.messages) {
        if (m.status === 'streaming') {
          m.status = 'error';
          m.wakePrompt = undefined;
          m.bridgeTaskId = undefined;
          m.bridgeDirectPrompt = undefined;
          if (!m.content?.trim()) {
            m.content = '（服务重启前未完成，请重新发送）';
          }
          cleaned = true;
        }
      }
      if (disk.status === 'running' && !this.activePromises.has(runId) && !this.aborters.has(runId)) {
        let interrupted = false;
        for (const node of Object.values(disk.nodes)) {
          if (node.status === 'running') {
            node.status = 'failed';
            node.finishedAt = new Date().toISOString();
            node.error = '服务重启中断；核对是否已有副作用后再重跑。';
            node.logs.push(node.error);
            interrupted = true;
          } else if (node.status === 'queued') {
            node.status = 'idle';
          }
        }
        disk.status = interrupted ? 'failed' : 'idle';
        cleaned = true;
      }
      for (const state of Object.values(disk.nodes)) {
        // A restart cannot have a surviving in-process AbortController.
        if (state.stopRequested && state.status === 'failed') {
          state.stopRequested = false;
          state.stopped = true;
          state.controlId = crypto.randomUUID();
          cleaned = true;
        } else if (!state.controlId && state.status === 'idle') {
          state.controlId = crypto.randomUUID();
          cleaned = true;
        }
      }
      if (cleaned) saveRun(disk);
      this.runs.set(runId, disk);
    }
    return disk;
  }

  listRuns(): WorkflowRun[] {
    const diskRuns = listRuns();
    return diskRuns.map((r) => this.getRun(r.id) || r);
  }

  addMaterial(
    runId: string,
    params: { title: string; content: string; source?: 'manual' | 'file' },
  ): WorkflowRun {
    const run = this.getRun(runId);
    if (!run) throw new Error('找不到对应的聊天室');
    const title = params.title.trim().slice(0, 80) || '未命名资料';
    const content = params.content.trim();
    if (!content) throw new Error('资料内容不能为空');
    if (!Array.isArray(run.materials)) run.materials = [];

    const item: TaskMaterial = {
      id: `mat_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      title,
      content,
      source: params.source || 'manual',
      createdAt: new Date().toISOString(),
    };
    run.materials.unshift(item);

    const safeFile = title.replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]+/g, '_').slice(0, 48);
    saveArtifact(run.id, `material-${safeFile || item.id}.md`, `# ${title}\n\n${content}`);
    this.emitUpdate(run);
    return run;
  }

  deleteMaterial(runId: string, materialId: string): WorkflowRun {
    const run = this.getRun(runId);
    if (!run) throw new Error('找不到对应的聊天室');
    run.materials = (run.materials || []).filter((m) => m.id !== materialId);
    this.emitUpdate(run);
    return run;
  }

  private buildMaterialsContext(run: WorkflowRun, memberId?: string): string {
    const items = run.materials || [];
    const roomPart =
      items.length === 0
        ? ''
        : '\n\n【本任务共享参考资料】\n' +
          items
            .slice(0, 8)
            .map((m) => `### ${m.title}\n${m.content.slice(0, 2000)}`)
            .join('\n\n');
    const globalPart = buildGlobalWorkbenchContext(memberId);
    return `${globalPart}${roomPart}`;
  }

  exportMarkdown(runId: string): string {
    const run = this.getRun(runId);
    if (!run) throw new Error('找不到对应的聊天室');
    const workflow = run.workflow ?? loadWorkflow();
    const lines: string[] = [
      `# ${run.title}`,
      '',
      `- **房间 ID**：\`${run.id}\``,
      `- **本地代码目录**：\`${run.repoPath}\``,
      `- **当前状态**：${run.status}`,
      `- **更新时间**：${run.updatedAt}`,
      '',
    ];

    if (run.requirement) {
      lines.push('## 原始需求', '', run.requirement, '');
    }

    if (run.materials && run.materials.length > 0) {
      lines.push('## 共享参考资料', '');
      for (const m of run.materials) {
        lines.push(`### ${m.title}`, '', m.content, '');
      }
    }

    lines.push('## 各板块进度与产出', '');
    for (const node of workflow.nodes) {
      const st = run.nodes[node.id];
      const statusText = st?.status || 'idle';
      const who = st?.providerUsed ? `（${st.providerUsed}）` : '';
      lines.push(`### ${node.title}${who} — [${statusText}]`, '');
      if (st?.output?.trim()) {
        lines.push(st.output.trim(), '');
      } else {
        lines.push('_（暂无产出）_', '');
      }
    }
    return lines.join('\n');
  }

  private pushMessage(run: WorkflowRun, msg: Omit<ChatMessage, 'id' | 'createdAt'>): ChatMessage {
    if (!Array.isArray(run.messages)) run.messages = [];
    const created: ChatMessage = {
      id: `msg_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      createdAt: new Date().toISOString(),
      ...msg,
    };
    run.messages.push(created);
    if (run.messages.length > 200) {
      run.messages = run.messages.slice(-200);
    }
    return created;
  }

  private buildRecentHistory(run: WorkflowRun, limit = 12): string {
    const msgs = (run.messages || [])
      .filter((m) => m.status === 'done' && m.content.trim() && !m.retracted)
      .slice(-limit);
    if (msgs.length === 0) return '（暂无历史群聊消息）';
    return msgs
      .map((m) => {
        const tag = m.stageTitle ? `${m.senderName} · ${m.stageTitle}` : m.senderName;
        return `【${tag}】\n${m.content.slice(0, 1500)}${chatChangeNote(m)}`;
      })
      .join('\n\n---\n\n');
  }

  /** Rename a room (the journal cover masthead); returns null if the room does not exist */
  renameRun(runId: string, title: string): WorkflowRun | null {
    const run = this.getRun(runId);
    if (!run) return null;
    const next = title.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!next) return run;
    run.title = next;
    this.emitUpdate(run);
    return run;
  }

  /** Persist a new workspace directory on a room so refreshing never reverts to a deleted temp path. */
  updateRunRepoPath(runId: string, repoPath: string): WorkflowRun | null {
    const run = this.getRun(runId);
    if (!run) return null;
    const next = repoPath.trim();
    if (!next) return run;
    run.repoPath = next;
    this.emitUpdate(run);
    return run;
  }

  /** Rooms deleted while something was still running: never saved again. */
  private deletedRuns = new Set<string>();

  /** Stop everything in the room, forget it, and delete it from disk. */
  deleteRunRecord(runId: string): boolean {
    this.deletedRuns.add(runId);
    this.abortRun(runId);
    this.runs.delete(runId);
    return deleteRun(runId);
  }

  private emitUpdate(run: WorkflowRun, event?: Omit<RunEvent, 'id' | 'timestamp'>): void {
    if (this.deletedRuns.has(run.id)) return;
    run.updatedAt = new Date().toISOString();
    if (event) {
      run.events.push({
        id: crypto.randomUUID().slice(0, 8),
        timestamp: run.updatedAt,
        ...event,
      });
      if (run.events.length > 250) {
        run.events = run.events.slice(-250);
      }
    }
    saveRun(run);
    this.emit(`run:${run.id}`, run);
  }

  private appendNodeLog(run: WorkflowRun, nodeId: string, chunk: string): void {
    const state = run.nodes[nodeId];
    if (!state) return;
    const lines = chunk.slice(-32000)
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((line) => Boolean(line.trim()))
      .map((line) => runtimeText(line));
    if (lines.length === 0) return;
    state.logs.push(...lines);
    if (state.logs.length > 400) {
      state.logs = state.logs.slice(-400);
    }
    const streamingMsg = [...run.messages]
      .reverse()
      .find((m) => m.stageId === nodeId && m.status === 'streaming');
    if (streamingMsg) {
      streamingMsg.logs.push(...lines);
      if (streamingMsg.logs.length > 200) {
        streamingMsg.logs = streamingMsg.logs.slice(-200);
      }
    }
    const updatedAt = new Date().toISOString();
    (state.activity ??= { updatedAt }).updatedAt = updatedAt;
    run.updatedAt = updatedAt;
    this.emit(`run:${run.id}`, run);
  }

  private setNodeCommand(run: WorkflowRun, nodeId: string, command: string): void {
    const state = run.nodes[nodeId];
    if (!state || state.status !== 'running') return;
    const preview = runtimeText(command);
    if (state.commandPreview === preview) return;
    state.commandPreview = preview;
    this.appendNodeLog(run, nodeId, '[命令] ' + preview);
  }

  private workflowRunnerTrace(run: WorkflowRun, nodeId: string) {
    let invocation = '';
    return {
      onCommand: (command: string) => this.setNodeCommand(run, nodeId, command),
      onLog: (chunk: string) => this.appendNodeLog(run, nodeId, chunk),
      onLive: ({ step }: import('./liveEvents.js').LiveUpdate) => {
        if (step?.kind !== 'command') return;
        const state = run.nodes[nodeId];
        if (!state || state.status !== 'running') return;
        const message = [...run.messages].reverse().find((m) => m.stageId === nodeId && m.status === 'streaming');
        if (!message) return;
        const commands = message.steps ?? [];
        invocation ||= crypto.randomUUID().slice(0, 8);
        const safe = { ...step, id: invocation + ':' + step.id, title: runtimeText(step.title), command: step.command ? runtimeText(step.command) : undefined, detail: step.detail ? runtimeText(step.detail) : undefined };
        const index = commands.findIndex((c) => c.id === safe.id);
        if (index >= 0) commands[index] = { ...safe, command: safe.command || commands[index].command };
        else {
          commands.push(safe);
          if (commands.length > 24) commands.shift();
        }
        message.steps = commands;
        this.emit(`run:${run.id}`, run);
      },
    };
  }

  private dispatchWorkflowMember(
    run: WorkflowRun,
    agentId: string,
    task: Parameters<typeof agentHub.dispatchTask>[1] & { stageId: string },
    options: NonNullable<Parameters<typeof agentHub.dispatchTask>[2]>,
  ): Promise<string> {
    const state = run.nodes[task.stageId];
    const activity: NonNullable<NodeExecutionState['activity']> = {
      updatedAt: new Date().toISOString(),
      memberName: agentHub.getAgent(agentId)?.name,
    };
    state.activity = activity;
    const isCurrent = () => run.nodes[task.stageId]?.activity === activity && state.status === 'running';

    return agentHub.dispatchTask(agentId, task, {
      ...options,
      onLog: (chunk) => {
        if (isCurrent()) this.appendNodeLog(run, task.stageId, chunk);
      },
      onDispatched: (meta) => {
        if (!isCurrent()) return;
        activity.waitingForMember = true;
        options.onDispatched?.(meta);
      },
      onClaimed: (via) => {
        if (!isCurrent()) return;
        activity.waitingForMember = false;
        if (options.onClaimed) options.onClaimed(via);
        else this.appendNodeLog(run, task.stageId, `[${activity.memberName || agentId}] 已接单`);
      },
      onProgress: (count) => {
        if (isCurrent()) activity.count = count;
      },
    });
  }

  createAndStartRun(payload: CreateRunPayload): WorkflowRun {
    const workflow = loadWorkflow();
    const id = `room_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const now = new Date().toISOString();

    const reqText = (payload.requirement || '').trim();
    const shouldStart = payload.startWorkflow !== false && Boolean(reqText);
    const { nodes, inputNodeId } = initializeWorkflowNodes(workflow, reqText, now, shouldStart);

    const run: WorkflowRun = {
      id,
      title:
        payload.title?.trim() ||
        (reqText ? reqText.split(/\r?\n/)[0].slice(0, 28) : `协作群聊 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`),
      requirement: reqText,
      repoPath: payload.repoPath?.trim() || process.cwd(),
      branchName:
        payload.branchName?.trim() ||
        `feat/${id.replace('room_', '')}`,
      executionMode: payload.executionMode || 'real',
      autoMergeEnabled: Boolean(payload.autoMergeEnabled),
      autoDeployEnabled: Boolean(payload.autoDeployEnabled),
      checkCommand: payload.checkCommand?.trim() || 'npm run typecheck',
      deployCommand: payload.deployCommand?.trim() || '',
      status: shouldStart ? 'running' : 'idle',
      createdAt: now,
      updatedAt: now,
      nodes,
      workflow: shouldStart ? workflow : undefined,
      messages: [],
      events: [],
    };

    this.runs.set(id, run);

    if (shouldStart) {
      this.pushMessage(run, {
        role: 'user',
        senderId: 'human',
        senderName: '我',
        accentColor: '#0284c7',
        stageId: inputNodeId ?? 'user_requirement',
        stageTitle: '发起协作流程',
        content: reqText,
        logs: [],
        status: 'done',
      });
      saveArtifact(id, '00-requirement.md', reqText);
      this.emitUpdate(run, {
        type: 'run_started',
        message: `工作流已启动（${run.executionMode === 'mock' ? '画布演练' : '真实执行'}）`,
      });
      void this.scheduleLoop(run.id);
    } else {
      this.pushMessage(run, {
        role: 'system',
        senderId: 'system',
        senderName: '群助手',
        accentColor: '#64748b',
        content:
          '欢迎来到多模型本地协作聊天室！你可以在下方直接选择 `@Claude` / `@Gemini` / `@Codex` 等模型自由群聊，也可以输入需求点击 **「按板块跑流程」** 让各模型接力完成方案、拍板、研发与审查。',
        logs: [],
        status: 'done',
      });
      this.emitUpdate(run);
    }

    return run;
  }

  postSystemNotice(roomId: string, content: string): WorkflowRun | null {
    const run = this.getRun(roomId);
    if (!run) return null;
    this.pushMessage(run, {
      role: 'system',
      senderId: 'system',
      senderName: '群助手',
      accentColor: '#16a34a',
      content,
      logs: [],
      status: 'done',
    });
    this.emitUpdate(run);
    return run;
  }

  postAgentMessage(roomId: string, agentId: string, content: string): WorkflowRun | null {
    const run = this.getRun(roomId);
    const agent = agentHub.getAgent(agentId);
    if (!run || !agent) return null;
    this.pushMessage(run, {
      role: 'assistant',
      senderId: agent.id,
      senderName: agent.name,
      avatar: agent.avatar,
      accentColor: agent.accentColor,
      stageTitle: '主动发言',
      content: content.trim(),
      logs: [],
      status: 'done',
    });
    this.emitUpdate(run);
    return run;
  }

  private resolveActor(
    providers: ProviderConfig[],
    id: string,
  ): {
    id: string;
    shortName: string;
    avatar?: string;
    accentColor: string;
    isConnectedAgent: boolean;
    provider?: ProviderConfig;
  } {
    if (id) {
      const connected = agentHub.getAgent(id);
      if (connected) {
        return {
          id: connected.id,
          shortName: connected.name,
          avatar: connected.avatar,
          accentColor: connected.accentColor,
          isConnectedAgent: true,
        };
      }
      const exactProv = providers.find((p) => p.id === id);
      if (exactProv) {
        return {
          id: exactProv.id,
          shortName: exactProv.shortName,
          avatar: exactProv.avatar,
          accentColor: exactProv.accentColor,
          isConnectedAgent: false,
          provider: exactProv,
        };
      }
    }
    if (id) {
      // an id that matches nobody: say so instead of quietly handing the work to someone else
      throw new Error(`找不到成员「${id}」：可能已被删除或改了名字。请重新选择成员。`);
    }
    // Left open (''): the first online external agent, else the first model-pool member
    const firstOnline = agentHub.listAgents().find((a) => a.online);
    if (firstOnline && !id) {
      return {
        id: firstOnline.id,
        shortName: firstOnline.name,
        avatar: firstOnline.avatar,
        accentColor: firstOnline.accentColor,
        isConnectedAgent: true,
      };
    }
    const found = providers[0];
    return {
      id: found.id,
      shortName: found.shortName,
      avatar: found.avatar,
      accentColor: found.accentColor,
      isConnectedAgent: false,
      provider: found,
    };
  }

  private extractMentionedActorIds(
    text: string,
    senderId: string,
    providers: ProviderConfig[],
  ): string[] {
    if (!text || !text.includes('@')) return [];
    const candidates: Array<{ id: string; name: string }> = [];
    for (const a of agentHub.listAgents()) {
      if (a.online && a.id !== senderId && !isCodexSetupName(a.modelName || a.name)) {
        candidates.push({ id: a.id, name: a.name });
      }
    }
    for (const p of providers) {
      if (p.offline || p.id === senderId || isCodexSetupProvider(p)) continue;
      if (!candidates.some((c) => c.id === p.id)) {
        candidates.push({ id: p.id, name: p.shortName });
      }
    }
    if (candidates.length === 0) return [];

    const matched: string[] = [];
    let remaining = text.toLowerCase();
    // 1. Exact longest-name match first (handles spaces like "@AWS Quick", "@Gemini 4 Hydrogen");
    //    an "@" inside an email address or domain does not count
    const sorted = [...candidates].sort((a, b) => b.name.length - a.name.length);
    for (const c of sorted) {
      if (hasMention(remaining, c.name)) {
        matched.push(c.id);
        remaining = removeMention(remaining, c.name);
      }
    }

    // 2. Fallback short-token @word match (e.g. "@DeepSeek" or "@AWS")
    const tokens = mentionTokens(remaining);
    for (const token of tokens) {
      if (isCodexSetupName(token)) continue;
      if (token.length < 2) continue;
      if (token === '全员' || token === 'all') {
        for (const c of candidates) matched.push(c.id);
        continue;
      }
      for (const c of candidates) {
        const lowerName = c.name.toLowerCase();
        if (lowerName.includes(token) || c.id.toLowerCase().includes(token)) {
          matched.push(c.id);
        }
      }
    }

    return Array.from(new Set(matched)).filter((id) => id !== senderId);
  }

  async sendChatMessage(runId: string, payload: ChatSendPayload): Promise<WorkflowRun> {
    const run = this.getRun(runId);
    if (!run) throw new Error('找不到对应的聊天室');

    const rawAttachments = Array.isArray(payload.attachments) ? payload.attachments : [];
    const content = (payload.content || '').trim();
    if (!content && rawAttachments.length === 0) throw new Error('请输入消息内容或上传文件');

    const displayAttachments = rawAttachments.map((a) => ({
      id: a.id,
      name: a.name,
      size: a.size,
      mimeType: a.mimeType,
      savedPath: a.savedPath,
      url: a.url,
    }));

    const attachmentsPromptBlock =
      rawAttachments.length === 0
        ? ''
        : '\n\n【用户随消息上传的文件附件】\n' +
          rawAttachments
            .map((a, idx) => {
              const header = `${idx + 1}. 文件名：${a.name}（${a.mimeType || 'file'}, ${Math.max(1, Math.round(a.size / 1024))} KB）${a.savedPath ? `\n   本地路径：${a.savedPath}` : ''}`;
              if (a.textContent?.trim()) {
                return `${header}\n   文件内容：\n\`\`\`\n${a.textContent.slice(0, 12000)}\n\`\`\``;
              }
              return `${header}\n   （二进制/图片文件已保存在上述本地路径，如需解析可直接读取该路径）`;
            })
            .join('\n\n');

    const effectiveContent = content || `请查看我上传的 ${rawAttachments.length} 个文件：${rawAttachments.map((a) => a.name).join('、')}`;
    const contentWithAttachments = attachmentsPromptBlock
      ? `${effectiveContent}${attachmentsPromptBlock}`
      : effectiveContent;

    if (payload.mode === 'workflow') {
      if (payload.workflow && (!Array.isArray(payload.workflow.nodes) || payload.workflow.nodes.length === 0 || !Array.isArray(payload.workflow.edges))) {
        throw new Error('工作流需要有效的节点和连线列表');
      }
      // Let the previous scheduler finish cancelling before replacing its shared run state.
      while (this.activePromises.has(runId)) {
        this.abortAllForRun(runId);
        await this.activePromises.get(runId);
      }
    }

    // The run's mode belongs to its workflow: while one is running or waiting for approval, a chat
    // message uses its own mode for its replies without switching the workflow from dry run to real.
    const workflowBusy =
      Object.values(run.nodes).some((s) => s.stopped || s.stopRequested) ||
      (run.status === 'running' || run.status === 'waiting_approval') &&
      Object.values(run.nodes).some((s) => s.status === 'running' || s.status === 'queued' || s.status === 'waiting_approval');
    if (payload.executionMode && (payload.mode === 'workflow' || !workflowBusy)) run.executionMode = payload.executionMode;
    const chatExecutionMode = payload.executionMode || run.executionMode;
    if (payload.repoPath?.trim()) run.repoPath = payload.repoPath.trim();

    if (run.title.startsWith('协作群聊') || run.title === '公共协作群聊' || run.title === '新协作会话') {
      run.title = deriveRoomTitle(effectiveContent);
    }

    // Mode 1: Launch full modular workflow right inside this chatroom
    if (payload.mode === 'workflow') {
      if (!payload.workflow && payload.workflowTemplateId) {
        const matchedTpl = loadWorkflowTemplates().find((t) => t.id === payload.workflowTemplateId);
        if (matchedTpl) {
          saveWorkflow(structuredClone(matchedTpl.workflow));
        }
      }
      const workflow = payload.workflow ? structuredClone(payload.workflow) : loadWorkflow();
      const now = new Date().toISOString();
      const { nodes, inputNodeId } = initializeWorkflowNodes(workflow, contentWithAttachments, now, true);
      run.requirement = contentWithAttachments;
      run.deliveryApproval = undefined;
      run.deliveryCheck = undefined;
      run.previewUrl = undefined;
      run.workflow = workflow;
      run.nodes = nodes;
      this.pushMessage(run, {
        role: 'user',
        senderId: 'human',
        senderName: '我',
        accentColor: '#0284c7',
        stageId: inputNodeId ?? 'user_requirement',
        stageTitle: `启动工作流 · ${workflow.name}`,
        content: effectiveContent,
        attachments: displayAttachments.length > 0 ? displayAttachments : undefined,
        logs: [],
        status: 'done',
      });
      run.status = 'running';
      saveArtifact(run.id, '00-requirement.md', contentWithAttachments);
      this.emitUpdate(run, {
        type: 'run_started',
        message: `已在当前聊天室启动工作流「${workflow.name}」`,
      });
      void this.scheduleLoop(run.id);
      return run;
    }

    // Mode 2: Free-form group chat with 1 or more @mentioned models (CLI providers OR live self-joined Agents!)
    const providers = loadProviders();
    const targetIds =
      Array.isArray(payload.targetProviderIds) && payload.targetProviderIds.length > 0
        ? payload.targetProviderIds
        : [];

    const actors = targetIds.map((id) => this.resolveActor(providers, id));
    if (actors.some((actor) => actor.isConnectedAgent
      ? isCodexSetupName(agentHub.getAgent(actor.id)?.modelName || actor.shortName)
      : actor.provider && isCodexSetupProvider(actor.provider))) {
      throw new Error('请先点击「选择 Codex 模型」，再点名要调用的具体模型。');
    }
    const uniqueActors = actors.filter(
      (a, idx) => actors.findIndex((x) => x.id === a.id) === idx,
    );

    const editMode = Boolean(payload.editMode);
    const mentionPrefix =
      uniqueActors.map((t) => `@${t.shortName}`).join(' ') + (editMode && uniqueActors.length ? ' · 改文件模式' : '');
    // Changing direction: stop whatever is still running in this room, then send
    let interrupted = false;
    let interruptNote = '';
    if (payload.interrupt && (run.messages.some((m) => m.status === 'streaming') || this.aborters.has(run.id))) {
      const stopped = run.messages.filter((m) => m.role === 'assistant' && m.status === 'streaming');
      interruptNote = stopped.length
        ? `已打断上一轮：停掉 ${stopped.length} 条进行中的回复（${[...new Set(stopped.map((m) => m.senderName))].join('、')}）`
        : '已打断上一轮：停掉还在进行的互聊接力';
      this.abortRun(run.id);
      interrupted = true;
      this.pushMessage(run, {
        role: 'system',
        senderId: 'system',
        senderName: '群助手',
        accentColor: '#f59e0b',
        content: '已打断上一轮回复，按下面的新指令继续。',
        logs: [],
        status: 'done',
      });
    }
    const userMessage = this.pushMessage(run, {
      role: 'user',
      senderId: 'human',
      senderName: '我',
      accentColor: '#0284c7',
      stageTitle: mentionPrefix || undefined,
      content: effectiveContent,
      attachments: displayAttachments.length > 0 ? displayAttachments : undefined,
      logs: [],
      status: 'done',
    });

    if (interruptNote) {
      this.emitUpdate(run, { type: 'chat_interrupted', turnId: userMessage.id, message: `${interruptNote}，按新指令继续` });
    }
    const sentEvent = {
      type: 'chat_sent' as const,
      turnId: userMessage.id,
      message: `群聊消息已发送 · ${uniqueActors.length} 位目标成员`,
    };
    if (uniqueActors.length === 0) {
      this.emitUpdate(run, sentEvent);
      return run;
    }

    // Keep the first reply's context fixed even if another message arrives during preparation.
    const initialHistory = this.buildRecentHistory(run, 14);
    const dispatchStarts = new Map(uniqueActors
      .filter((actor) => actor.isConnectedAgent)
      .map((actor) => [actor.id, this.reserveChatDispatch(actor.id)] as const));

    const rawRelayMax = payload.autoRelayMaxRounds;
    const autoRelayMaxRounds =
      rawRelayMax === -1
        ? -1
        : typeof rawRelayMax === 'number' && Number.isFinite(rawRelayMax) && rawRelayMax > 0
          ? Math.min(999, Math.floor(rawRelayMax))
          : 0;
    const relayEnabled = autoRelayMaxRounds !== 0;

    run.status = 'running';
    this.emitUpdate(run, sentEvent);

    const aborter = new AbortController();
    this.registerAborter(run.id, aborter);
    this.turnAborters.set(userMessage.id, aborter);

    const waitAbortable = (ms: number) =>
      new Promise<void>((resolve) => {
        if (aborter.signal.aborted) {
          resolve();
          return;
        }
        const t = setTimeout(() => {
          aborter.signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(t);
          resolve();
        };
        aborter.signal.addEventListener('abort', onAbort, { once: true });
      });

    // Run initial mentioned models in parallel, then optionally auto-relay AI @mentions up to autoRelayMaxRounds (-1 = unlimited)
    void (async () => {
      let relayRound = 0;
      try {
        const [repoContext, gitSummary] = await Promise.all([
          collectRepoContext(run.repoPath),
          collectGitSummary(run.repoPath),
        ]);

        const buildRelayHint = (currentActorId: string, roundIdx: number): string => {
          if (!relayEnabled) return '';
          const onlinePeers = [
            ...agentHub
              .listAgents()
              .filter((a) => a.online && a.id !== currentActorId && !isCodexSetupName(a.modelName || a.name))
              .map((a) => `@${a.name}`),
            ...providers
              .filter((p) => !p.offline && p.id !== currentActorId && !isCodexSetupProvider(p))
              .map((p) => `@${p.shortName}`),
          ];
          const uniquePeers = Array.from(new Set(onlinePeers));
          if (uniquePeers.length === 0) return '';
          const limitLabel =
            autoRelayMaxRounds === -1
              ? `当前为无限互聊模式（第 ${roundIdx + 1} 轮，用户可随时点击停止）`
              : `当前剩余可接力轮数：${Math.max(0, autoRelayMaxRounds - roundIdx)} 轮`;
          return `\n\n【群聊互聊接力说明】${limitLabel}。群里其他在线成员：${uniquePeers.join('、')}。如果你想继续向某位成员发言或追问，请在正文中直接 @对方完整名字，系统会自动接力给他；若话题已自然收尾无需继续，则不要 @任何人。\n@ 别人交接时写清楚三件事：你已经做完了什么、要他具体做什么、还有哪些没定的地方。他看不到你的思考过程，只看得到你这条回复。`;
        };

        const directWriters = new Set<string>();
        const overlapped = new Set<string>();

        const dispatchOneActor = async (
          actor: ReturnType<WorkflowEngine['resolveActor']>,
          promptBody: string,
          relayTag?: string,
          roundIdx = 0,
        ): Promise<{ actorId: string; actorName: string; content: string; ok: boolean }> => {
          const start = roundIdx === 0 ? dispatchStarts.get(actor.id) : undefined;
          if (start) await start.previous;
          if (aborter.signal.aborted) {
            return { actorId: actor.id, actorName: actor.shortName, content: '', ok: false };
          }
          const startMs = Date.now();
          const useMock =
            !actor.isConnectedAgent &&
            (chatExecutionMode === 'mock' || Boolean(actor.provider?.forceMock));
          const isApi = isApiProvider(actor.provider);
          const connHint = actor.isConnectedAgent
            ? agentHub.getConnectionHint(actor.id)
            : 'auto';
          const isListeningAgent = connHint === 'listening';
          const isReconnectingAgent = connHint === 'reconnecting';
          const isBridgeAgent = connHint === 'bridge';
          const isManualAgent =
            actor.isConnectedAgent &&
            (connHint === 'manual' || isReconnectingAgent || isBridgeAgent);
          const recentHistory = roundIdx === 0 ? initialHistory : this.buildRecentHistory(run, 14);
          const relayHint = buildRelayHint(actor.id, roundIdx);
          const materialsContext = this.buildMaterialsContext(run, actor.id);

          const baseStageTitle = actor.isConnectedAgent
            ? isListeningAgent
              ? '实时待命 · 自动响应'
              : isReconnectingAgent
                ? '待命接单中'
                : isBridgeAgent
                  ? '文件桥接 · 等待回执'
                  : isManualAgent
                    ? '等待接单'
                    : '自动拉起'
            : useMock
              ? '群聊 · 模拟'
              : isApi
                ? '群聊 · API'
                : '群聊 · 订阅 CLI';

          const msg = this.pushMessage(run, {
            role: 'assistant',
            replyTo: userMessage.id,
            senderId: actor.id,
            senderName: actor.shortName,
            avatar: actor.avatar,
            accentColor: actor.accentColor,
            stageTitle: relayTag ? `${relayTag} · ${baseStageTitle}` : baseStageTitle,
            content: '',
            logs: [],
            wakePrompt: isManualAgent
              ? agentHub.buildWakePrompt(actor.id)
              : undefined,
            status: 'streaming',
          });
          let taskId: string | undefined;
          const trace = (type: ChatRunEventType, message: string) => this.emitUpdate(run, {
            type,
            turnId: userMessage.id,
            messageId: msg.id,
            memberId: actor.id,
            taskId,
            durationMs: msg.durationMs,
            message,
          });
          const msgAborter = new AbortController();
          this.messageAborters.set(msg.id, msgAborter);
          const forwardAbort = () => msgAborter.abort();
          aborter.signal.addEventListener('abort', forwardAbort, { once: true });
          trace('chat_started', `「${actor.shortName}」准备接收群聊任务`);

          const onLog = (chunk: string) => {
            const lines = chunk.replace(/\r?\n/g, '\n').split('\n').filter((l) => l.trim());
            if (lines.length === 0) return;
            msg.logs.push(...lines);
            if (msg.logs.length > 200) msg.logs = msg.logs.slice(-200);
            this.emit(`run:${run.id}`, run);
          };
          // live text and tool steps from Claude / Codex, pushed to the page a few times a second
          let liveTimer: ReturnType<typeof setTimeout> | undefined;
          const pushLive = () => {
            if (liveTimer) return;
            liveTimer = setTimeout(() => {
              liveTimer = undefined;
              if (msg.status === 'streaming') this.emit(`run:${run.id}`, run);
            }, 250);
          };
          const onLive = (u: LiveUpdate) => {
            if (u.text !== undefined) msg.liveText = u.text;
            if (u.textDelta) msg.liveText = (msg.liveText || '') + u.textDelta;
            if (msg.liveText && msg.liveText.length > 20000) msg.liveText = msg.liveText.slice(-20000);
            if (u.step) {
              const steps = (msg.steps ||= []);
              const i = steps.findIndex((s) => s.id === u.step!.id);
              if (i >= 0) steps[i] = u.step;
              else steps.push(u.step);
              if (steps.length > 120) msg.steps = steps.slice(-120);
            }
            pushLive();
          };

          const onClaimed = (via: 'wait' | 'pull' | 'progress' | 'bridge') => {
            msg.wakePrompt = undefined;
            msg.bridgeDirectPrompt = undefined;
            const claimedLabel =
              via === 'bridge' ? '文件桥接 · 已回执' : '已接单 · 生成中';
            msg.stageTitle = relayTag ? `${relayTag} · ${claimedLabel}` : claimedLabel;
            trace('chat_claimed', `「${actor.shortName}」已接单（${via}）`);
          };

          let capturedUsage: TokenUsage | undefined;
          // Edit mode: a subscription CLI member works in its own worktree; anyone else writing files writes
          // the workspace directly, so take a snapshot to show afterwards what changed.
          const isCliMember = !actor.isConnectedAgent && !isApi && !useMock;
          let chatWt: NodeWorktree | undefined;
          let releaseEdit: (() => void) | undefined;
          if (editMode && isCliMember) {
            // one member edits at a time, each starting from the previous one's result
            const lock = this.acquireEditLock(run.id);
            releaseEdit = lock.release;
            if (lock.waiting) {
              trace('chat_edit_queued', `「${actor.shortName}」排队改文件：等前面的成员改完，在它的结果上继续`);
              const before = msg.stageTitle;
              msg.stageTitle = relayTag ? `${relayTag} · 排队改文件` : '排队改文件';
              onLog('[改文件] 前面还有成员在改文件：等它改完，在它的结果上继续');
              this.emitUpdate(run);
              await Promise.race([
                lock.ready,
                new Promise<void>((resolve) => msgAborter.signal.addEventListener('abort', () => resolve(), { once: true })),
              ]);
              msg.stageTitle = before;
            }
          }
          if (editMode && isCliMember && !msgAborter.signal.aborted) {
            try {
              chatWt = await startPiece(run, `chat-${msg.id}`);
              msg.worktree = chatWt;
              trace('chat_edit_started', `「${actor.shortName}」开始改文件（从协作分支 ${chatWt.baseCommit.slice(0, 7)} 开始）`);
              onLog(`[改文件] 已创建独立工作区：${chatWt.path}，从本会话协作分支的最新进度开始（含其他成员的改动）`);
            } catch (err) {
              onLog(`[改文件] ${err instanceof Error ? err.message : String(err)}；这条回复不改文件，只回复文字`);
            }
          } else if (editMode && isApi && !useMock) {
            onLog('[改文件] API 成员不能直接改文件，这条回复只有文字');
          }
          // Members without a worktree of their own read the collaboration branch's progress, if any
          const readCwd = chatWt || isApi || useMock || actor.isConnectedAgent ? run.repoPath : await readPathFor(run).catch(() => run.repoPath);
          const collabActive = run.collab?.status === 'active' && (run.collab.filesChanged > 0 || run.collab.pieces > 0);
          const collabHint = !collabActive
            ? ''
            : chatWt
              ? ''
              : actor.isConnectedAgent
                ? `\n\n【协作进度】本会话其他成员改过的文件在协作分支上，还没写进工作区。最新的完整代码在这个目录（只读查看，不要在这里改）：${run.collab!.viewCwd}`
                : `\n\n【协作进度】你看到的目录（${readCwd}）已经包含本会话其他成员的改动；工作区里还没有这些改动。`;
          const editHint = (chatWt
            ? `\n\n【改文件模式】你在独立的 git 工作区里（${chatWt.cwd}），它从本会话协作分支的最新进度开始，已经包含其他成员的改动。可以直接修改里面的文件；改完会并入协作分支，用户确认后才写进工作区。只改完成任务需要的文件，并在回复里说明改了什么。`
            : editMode && actor.isConnectedAgent
              ? `\n\n【改文件模式】用户允许你修改工作区 ${run.repoPath} 里的文件。你的改动会直接写进工作区（不经过独立分支），请只改需要改的文件，并在回复里列出改了哪些文件。`
              : editMode
                ? ''
                : '\n\n【只读】用户没有开启「改文件」模式：请不要修改工作区里的任何文件。需要改代码时，给出改法，或提醒用户打开「改文件」模式。') + collabHint;
          const watchWrites = !chatWt && !isApi && !useMock;
          const before = watchWrites ? await snapshotWorkspace(run.repoPath).catch(() => null) : null;
          if (before) {
            for (const id of directWriters) overlapped.add(id);
            if (directWriters.size > 0) overlapped.add(msg.id);
            directWriters.add(msg.id);
          }
          const recordDirectWrites = async () => {
            if (!before) return;
            directWriters.delete(msg.id);
            const after = await snapshotWorkspace(run.repoPath).catch(() => null);
            if (!after) return;
            const changed = diffSnapshots(before, after);
            if (changed.length === 0) return;
            msg.workspaceChanges = changed.slice(0, 200);
            msg.workspaceChangesShared = overlapped.has(msg.id) || undefined;
            onLog(
              `[工作区] ${editMode ? '' : '只读模式下仍然'}直接改动了 ${changed.length} 个文件：${changed.slice(0, 8).join('、')}${changed.length > 8 ? ' 等' : ''}${msg.workspaceChangesShared ? '（同一时间还有其他成员在改，可能包含他们的改动）' : ''}`,
            );
          };
          let promptTextForUsage = `${recentHistory}\n${promptBody}${materialsContext}${relayHint}`;

          try {
            msgAborter.signal.throwIfAborted();
            // what others changed since this member last spoke, so it does not work blind
            const othersNote = useMock ? '' : await this.othersChangesNote(run, actor.id).catch(() => '');
            if (actor.isConnectedAgent) {
              msg.commandPreview = `Agent 长轮询派单 → ${actor.shortName} (${actor.id})`;
              const fullAgentPrompt = `${promptBody}${materialsContext}${othersNote}${relayHint}${editHint}${browserHintFor(actor.id)}`;
              promptTextForUsage = `${recentHistory}\n${fullAgentPrompt}`;
              // Allow the next message to enqueue as soon as this dispatch starts.
              start?.release();
              msg.content = await agentHub.dispatchTask(
                actor.id,
                {
                  roomId: run.id,
                  kind: 'chat',
                  stageTitle: relayTag || '群聊 @回复',
                  repoPath: run.repoPath,
                  prompt: fullAgentPrompt,
                  recentHistory,
                },
                {
                  signal: msgAborter.signal,
                  onLog,
                  onDispatched: (meta) => {
                    taskId = meta.taskId;
                    msg.bridgeTaskId = meta.taskId;
                    msg.bridgeDirectPrompt = meta.directPrompt;
                    trace('chat_dispatched', `已将任务加入「${actor.shortName}」的队列`);
                  },
                  onClaimed,
                  onUsage: (u) => {
                    capturedUsage = u;
                  },
                },
              );
            } else if (useMock) {
              msg.commandPreview = isApi
                ? `[模拟演练] API ${actor.provider!.model || actor.shortName}`
                : `[模拟演练] ${actor.provider!.command} ${actor.provider!.args.join(' ')}`;
              msg.content = await runMockChatReply({
                providerName: actor.shortName,
                userMessage: promptBody,
                recentHistory,
                repoPath: run.repoPath,
                onLog,
                signal: msgAborter.signal,
              });
            } else {
              const prompt = `你正在一个多模型本地协作公共聊天室中，当前你的身份是「${actor.shortName}」。你可以看到用户和群里其他模型刚才的发言，请直接、简洁、有针对性地回复（支持 Markdown）。${relayHint}

【目标本地代码目录】
${chatWt ? chatWt.cwd : readCwd}

【目录快照】
${repoContext}

【Git 状态】
${gitSummary}${materialsContext}

【最近群聊记录】
${recentHistory}${othersNote}

【当前需要你回复的消息】
${promptBody}${editHint}`;
              promptTextForUsage = prompt;
              const res = isApi
                ? await runProviderApi(actor.provider!, prompt, {
                    signal: msgAborter.signal,
                    onLog,
                  })
                : await runProviderCli(actor.provider!, prompt, {
                    cwd: chatWt ? chatWt.cwd : readCwd,
                    allowEdits: Boolean(chatWt),
                    signal: msgAborter.signal,
                    onLog,
                    onLive,
                  });
              msg.commandPreview = res.commandPreview;
              msg.content = res.output;
              if (res.usage) capturedUsage = res.usage;
            }
            if (chatWt) {
              const done = await finalizeNodeWorktree(chatWt, `聊天改动（${actor.shortName}）`);
              // join the collaboration branch (an empty piece is just removed)
              msg.worktree = await joinPiece(run, done);
              onLog(
                msg.worktree.status === 'collab'
                  ? `[改文件] 改了 ${done.filesChanged} 个文件 +${done.insertions} −${done.deletions}，已并入本会话的协作分支，后面的成员会在此基础上继续`
                  : msg.worktree.status === 'collab_conflict'
                    ? `[改文件] ${msg.worktree.error}`
                    : '[改文件] 这条回复没有改文件',
              );
            }
            await recordDirectWrites();
            msg.wakePrompt = undefined;
            msg.bridgeTaskId = undefined;
            msg.bridgeDirectPrompt = undefined;
            msg.stageTitle = relayTag || undefined;
            const finalUsage =
              capturedUsage ||
              normalizeTokenUsage(
                undefined,
                { inputText: promptTextForUsage, outputText: msg.content },
                'estimated',
              );
            msg.usage = finalUsage;
            if (!useMock) {
              recordMemberUsage(actor.id, finalUsage);
              autoRefreshBalance(actor.id);
            }
            msg.status = 'done';
            msg.liveText = undefined;
            msg.durationMs = Date.now() - startMs;
            this.promoteMessageToActualOrder(run, msg);
            trace('chat_completed', `「${actor.shortName}」已回复`);
            return { actorId: actor.id, actorName: actor.shortName, content: msg.content, ok: true };
          } catch (err) {
            msg.wakePrompt = undefined;
            msg.bridgeTaskId = undefined;
            msg.bridgeDirectPrompt = undefined;
            msg.stageTitle = relayTag || undefined;
            msg.status = 'error';
            msg.liveText = undefined;
            // steps that never finished did not finish
            for (const s of msg.steps || []) if (s.status === 'running') s.status = 'error';
            msg.durationMs = Date.now() - startMs;
            msg.content = msgAborter.signal.aborted
              ? '已取消等待（跳过本条回复）'
              : `回复失败：${err instanceof Error ? err.message : String(err)}`;
            if (chatWt) {
              msg.worktree = await discardNodeWorktree(chatWt).catch(() => ({ ...chatWt!, status: 'discarded' as const }));
            }
            await recordDirectWrites();
            trace(
              msgAborter.signal.aborted ? 'chat_canceled' : 'chat_failed',
              msgAborter.signal.aborted
                ? `「${actor.shortName}」的回复已取消`
                : `「${actor.shortName}」回复失败（${classifyModelFailure(err)}）`,
            );
            return { actorId: actor.id, actorName: actor.shortName, content: '', ok: false };
          } finally {
            aborter.signal.removeEventListener('abort', forwardAbort);
            this.messageAborters.delete(msg.id);
            directWriters.delete(msg.id);
            releaseEdit?.();
          }
        };

        // Non-blocking event-driven dispatch: each member triggers downstream @mention relays
        // immediately upon finishing, so ONE member stalled on a client confirmation dialog NEVER
        // blocks other members or freezes the chatroom's auto-relay!
        const inFlight = new Set<Promise<void>>();
        let reachedRelayCapNotice = false;

        const scheduleActor = (
          actor: ReturnType<WorkflowEngine['resolveActor']>,
          promptBody: string,
          relayTag: string | undefined,
          roundIdx: number,
        ): void => {
          const taskPromise = (async () => {
            const reply = await dispatchOneActor(actor, promptBody, relayTag, roundIdx);
            if (!relayEnabled || aborter.signal.aborted || !reply.ok || !reply.content.trim()) {
              return;
            }
            const mentionedIds = this.extractMentionedActorIds(
              reply.content,
              reply.actorId,
              providers,
            );
            if (mentionedIds.length === 0) return;

            if (autoRelayMaxRounds !== -1 && relayRound >= autoRelayMaxRounds) {
              if (!reachedRelayCapNotice) {
                reachedRelayCapNotice = true;
                this.pushMessage(run, {
                  role: 'system',
                  senderId: 'system',
                  senderName: '群助手',
                  accentColor: '#0284c7',
                  content: `已达到设定的互聊接力上限（**${autoRelayMaxRounds} 轮**），已自动暂停。可在输入框右下角调大轮数或设为 **∞ 无限** 后继续。`,
                  logs: [],
                  status: 'done',
                });
                this.emitUpdate(run);
              }
              return;
            }

            relayRound += 1;
            const myRound = relayRound;
            await waitAbortable(600);
            if (aborter.signal.aborted) return;

            const roundLabel =
              autoRelayMaxRounds === -1
                ? `无限互聊 · 第 ${myRound} 轮`
                : `互聊接力 · 第 ${myRound}/${autoRelayMaxRounds} 轮`;

            const relayPrompt = relayHandoffPrompt(effectiveContent, reply.actorName, reply.content);
            for (const targetId of mentionedIds) {
              const targetActor = this.resolveActor(providers, targetId);
              scheduleActor(targetActor, relayPrompt, roundLabel, myRound);
            }
          })();

          inFlight.add(taskPromise);
          void taskPromise.finally(() => {
            if (roundIdx === 0) dispatchStarts.get(actor.id)?.release();
            inFlight.delete(taskPromise);
          });
        };

        // Round 0: launch all initial @mentioned actors concurrently without wave barrier
        for (const actor of uniqueActors) {
          scheduleActor(actor, contentWithAttachments, undefined, 0);
        }

        // Wait until every scheduled reply & downstream relay finishes (or is individually cancelled)
        while (inFlight.size > 0) {
          await Promise.allSettled(Array.from(inFlight));
        }

        if (aborter.signal.aborted && relayRound > 0) {
          this.pushMessage(run, {
            role: 'system',
            senderId: 'system',
            senderName: '群助手',
            accentColor: '#f59e0b',
            content: `已手动停止互聊接力（共完成 **${relayRound} 轮**）。`,
            logs: [],
            status: 'done',
          });
          this.emitUpdate(run);
        }
      } finally {
        for (const start of dispatchStarts.values()) start.release();
        this.turnAborters.delete(userMessage.id);
        this.unregisterAborter(run.id, aborter);
        if (
          run.status === 'running' &&
          !this.aborters.has(run.id) &&
          !this.activePromises.has(run.id)
        ) {
          run.status = 'idle';
          this.emitUpdate(run);
        }
      }
    })();

    return run;
  }

  /**
   * Take back one of the user's messages: stop the turn it started (relays included), leave it and its
   * replies out of later prompts, and take their file changes back out of the collaboration branch.
   */
  async retractMessage(runId: string, messageId: string): Promise<WorkflowRun> {
    const run = this.getRun(runId);
    if (!run) throw new Error('找不到对应的聊天室');
    const msg = run.messages.find((m) => m.id === messageId);
    if (!msg || msg.role !== 'user') throw new Error('只能撤回自己发的消息');
    if (msg.retracted) return run;
    this.turnAborters.get(messageId)?.abort();
    const replies = run.messages.filter((m) => m.replyTo === messageId);
    for (const r of replies) {
      this.messageAborters.get(r.id)?.abort();
      if (r.status === 'streaming') {
        r.status = 'error';
        r.content = '已撤回';
        r.wakePrompt = undefined;
        r.bridgeTaskId = undefined;
        r.bridgeDirectPrompt = undefined;
      }
      r.retracted = true;
    }
    msg.retracted = true;
    const stoppedNow = replies.filter((r) => r.content === '已撤回' && r.status === 'error').length;
    this.emitUpdate(run, {
      type: 'chat_retracted',
      turnId: messageId,
      messageId,
      message:
        `撤回了一条消息「${msg.content.replace(/\s+/g, ' ').slice(0, 40)}${msg.content.length > 40 ? '…' : ''}」` +
        ` · 它引出的 ${replies.length} 条回复${stoppedNow ? `（其中 ${stoppedNow} 条还在进行，已停掉）` : ''}不再给后面的成员看`,
    });
    // newest first, so a later member's change built on an earlier one comes out first
    let reverted = 0;
    const failed: string[] = [];
    for (const r of [...replies].reverse()) {
      if (r.worktree?.status !== 'collab') continue;
      const files = r.worktree.files;
      const shown = files.slice(0, 5).join('、') + (files.length > 5 ? ` 等 ${files.length} 个文件` : '');
      try {
        r.worktree = await revertPiece(run, r.worktree, `${r.senderName} 的回复（撤回）`);
        reverted += 1;
        this.emitUpdate(run, {
          type: 'chat_reverted',
          turnId: messageId,
          messageId: r.id,
          memberId: r.senderId,
          message: `「${r.senderName}」改过的文件已从协作分支撤回：${shown || '（无文件）'}`,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        failed.push(`${r.senderName}：${reason}`);
        this.emitUpdate(run, {
          type: 'chat_revert_failed',
          turnId: messageId,
          messageId: r.id,
          memberId: r.senderId,
          message: `「${r.senderName}」改过的文件没法单独撤回（${shown}）：${reason}`,
        });
      }
    }
    this.pushMessage(run, {
      role: 'system',
      senderId: 'system',
      senderName: '群助手',
      accentColor: '#64748b',
      content:
        `已撤回一条消息和它引出的 ${replies.length} 条回复，后面的成员不会再看到它们。` +
        (reverted ? `其中 ${reverted} 条回复改过的文件已从协作分支撤回。` : '') +
        (failed.length ? `\n\n这些改动没法单独撤回，还留在协作分支上：\n${failed.map((f) => `- ${f}`).join('\n')}` : ''),
      logs: [],
      status: 'done',
    });
    if (!run.messages.some((m) => m.status === 'streaming') && run.status === 'running' && !this.activePromises.has(run.id)) {
      run.status = 'idle';
    }
    this.emitUpdate(run);
    return run;
  }

  cancelMessage(runId: string, messageId: string): WorkflowRun | null {
    const run = this.getRun(runId);
    if (!run) return null;
    const msgAborter = this.messageAborters.get(messageId);
    if (msgAborter) {
      try {
        msgAborter.abort();
      } catch {
        // ignore
      }
      this.messageAborters.delete(messageId);
    }
    const targetMsg = run.messages.find((m) => m.id === messageId);
    if (targetMsg && targetMsg.status === 'streaming') {
      targetMsg.wakePrompt = undefined;
      targetMsg.bridgeTaskId = undefined;
      targetMsg.bridgeDirectPrompt = undefined;
      targetMsg.status = 'error';
      targetMsg.content = '已取消等待（跳过本条回复）';
    }
    const stillStreaming = run.messages.some((m) => m.status === 'streaming');
    if (!stillStreaming && run.status === 'running' && !this.activePromises.has(run.id)) {
      run.status = 'idle';
    }
    this.emitUpdate(run);
    return run;
  }

  abortRun(runId: string): WorkflowRun | null {
    const run = this.getRun(runId);
    if (!run) return null;
    this.abortAllForRun(runId);
    for (const msg of run.messages) {
      if (msg.status === 'streaming') {
        const ma = this.messageAborters.get(msg.id);
        if (ma) {
          try {
            ma.abort();
          } catch {
            // ignore
          }
          this.messageAborters.delete(msg.id);
        }
        msg.wakePrompt = undefined;
        msg.bridgeTaskId = undefined;
        msg.bridgeDirectPrompt = undefined;
        msg.status = 'error';
        msg.content = '已手动停止等待';
      }
    }
    for (const state of Object.values(run.nodes)) {
      if (state.status === 'running' || state.status === 'queued') {
        state.status = 'failed';
        state.error = '已被用户手动终止';
        state.finishedAt = new Date().toISOString();
      }
    }
    run.status = 'aborted';
    this.emitUpdate(run, {
      type: 'run_aborted',
      message: '工作流已被手动终止',
    });
    return run;
  }

  submitApproval(runId: string, payload: ApprovalPayload): WorkflowRun {
    const run = this.getRun(runId);
    if (!run) {
      throw new Error('找不到对应的运行记录');
    }
    const gate = payload.nodeId
      ? run.nodes[payload.nodeId]
      : Object.values(run.nodes).find((n) => n.status === 'waiting_approval');
    if (!gate || gate.status !== 'waiting_approval') {
      throw new Error(payload.nodeId ? '这个拍板节点当前不在等待中' : '当前不处于「拍板」等待状态');
    }
    const gateId = gate.nodeId;

    const now = new Date().toISOString();
    const feedback = payload.feedback?.trim() || '';

    if (payload.decision === 'approved') {
      if (payload.overrideSynthesis?.trim() && run.nodes.synthesize) {
        run.nodes.synthesize.output = payload.overrideSynthesis.trim();
        saveArtifact(run.id, 'synthesize.md', run.nodes.synthesize.output);
      }
      gate.status = 'completed';
      gate.decision = 'approved';
      gate.humanFeedback = feedback;
      gate.finishedAt = now;
      gate.output = feedback
        ? `**拍板通过**\n\n补充指示：${feedback}`
        : '**拍板通过**（按合成方案进入后续阶段）';
      gate.logs.push('用户已拍板通过，继续推进后续板块。');
      this.pushMessage(run, {
        role: 'user',
        senderId: 'human',
        senderName: '我',
        accentColor: '#16a34a',
        stageId: gateId,
        stageTitle: '拍板通过',
        content: feedback ? `拍板通过！补充指示：${feedback}` : '拍板通过，请按合成方案继续推进后续板块。',
        logs: [],
        status: 'done',
      });
      run.status = 'running';

      this.emitUpdate(run, {
        type: 'approval_submitted',
        nodeId: gateId,
        message: '已拍板通过，继续执行后续板块',
      });

      void this.scheduleLoop(run.id);
      return run;
    }

    // Rejected -> reset upstream non-input stages before this gate
    if (!feedback) {
      throw new Error('打回重议时请填写修改意见，以便前序板块针对性调整');
    }
    // Redo only what feeds this gate (its ancestors) plus the gate itself. Other branches may still be
    // running in parallel and must not be reset under their feet.
    const wf = run.workflow ?? loadWorkflow();
    const byId = new Map(wf.nodes.map((n) => [n.id, n]));
    const ancestors = new Set<string>();
    const stack = [...(byId.get(gateId)?.dependsOn || [])];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (ancestors.has(id)) continue;
      ancestors.add(id);
      stack.push(...(byId.get(id)?.dependsOn || []));
    }
    const resetIds = [...ancestors, gateId].filter((id) => {
      const n = byId.get(id);
      const st = run.nodes[id];
      return n && n.kind !== 'human_input' && st && st.status !== 'running';
    });
    for (const nid of resetIds) {
      const prev = run.nodes[nid];
      run.nodes[nid] = {
        nodeId: nid,
        controlId: crypto.randomUUID(),
        status: 'idle',
        output: '',
        logs: prev ? [...prev.logs.slice(-10), '--- 因拍板打回，准备重新生成 ---'] : [],
        humanFeedback: feedback,
      };
    }
    run.nodes[gateId].decision = 'rejected';
    run.nodes[gateId].humanFeedback = feedback;
    run.deliveryApproval = undefined;
    run.deliveryCheck = undefined;
    this.pushMessage(run, {
      role: 'user',
      senderId: 'human',
      senderName: '我',
      accentColor: '#d97706',
      stageId: gateId,
      stageTitle: '打回重议',
      content: `打回重议：${feedback}`,
      logs: [],
      status: 'done',
    });
    run.status = 'running';

    this.emitUpdate(run, {
      type: 'approval_submitted',
      nodeId: gateId,
      message: `已打回重议：${feedback.slice(0, 80)}`,
    });

    void this.scheduleLoop(run.id);
    return run;
  }

  /** Stop one scheduler slot, not the run-wide aborter shared by sibling branches. */
  controlNode(runId: string, nodeId: string, action: 'stop' | 'resume' | 'steer', controlId: string, message?: string): WorkflowRun {
    const run = this.getRun(runId);
    const node = run?.workflow?.nodes.find((n) => n.id === nodeId);
    const state = run && Object.hasOwn(run.nodes, nodeId) ? run.nodes[nodeId] : undefined;
    if (!run || !state || !node) throw new HttpError('找不到这个工作流步骤', 404);
    if (!controlId || state.controlId !== controlId || state.stopRequested ||
        node.enabled === false || node.kind === 'human_gate' || node.kind === 'human_input' ||
        run.status === 'aborted' || run.status === 'completed' && !state.stopped) {
      throw new HttpError('步骤已改变或不能操作，请刷新任务卡', 409);
    }
    const announce = (text: string) => {
      state.controlId = crypto.randomUUID();
      this.appendNodeLog(run, nodeId, text);
      this.emitUpdate(run, { type: 'node_log', nodeId, message: '「' + node.title + '」' + text });
    };
    if (action === 'steer') {
      if (node.kind !== 'llm' || (!state.stopped && !['idle', 'queued', 'running'].includes(state.status))) {
        throw new HttpError('只能向待执行、执行中或已停止的普通模型步骤留言', 409);
      }
      if (typeof message !== 'string' || !message.trim() || message.length > 2000) throw new HttpError('留言须为 1 至 2000 字');
      state.steeringNote = message.trim();
      announce(state.status === 'running' ? '已登记新方向，本轮成功后按留言再执行一轮。' : '已登记新方向，在本步骤启动时使用。');
      return run;
    }
    if (action === 'resume') {
      if (!state.stopped || state.status !== 'failed' || this.nodeAborters.has(state)) {
        throw new HttpError('只能重新执行已停止的步骤', 409);
      }
      // Descendants never ran: a stopped node is failed, not skipped. No sibling resets,
      // and no abortAllForRun as used for a graph-wide rerun.
      run.nodes[nodeId] = {
        nodeId, status: 'idle', output: '', logs: [...state.logs.slice(-30), '从已停止的步骤重新开始。'],
        controlId: crypto.randomUUID(), humanFeedback: state.humanFeedback,
        inlineReviewFeedback: state.inlineReviewFeedback,
        steeringNote: state.steeringNote || state.steeringApplied,
      };
      run.deliveryApproval = undefined;
      run.deliveryCheck = undefined;
      run.status = 'running';
      this.emitUpdate(run, { type: 'run_started', nodeId, message: '单独重跑「' + node.title + '」，保留其他分支进度。' });
      this.scheduleLoop(runId);
      return run;
    }
    if (action !== 'stop') throw new HttpError('无效操作');
    if (state.status === 'queued') {
      state.status = 'failed';
      state.finishedAt = new Date().toISOString();
      state.stopped = true;
      state.error = '已停止排队，下游等待本步骤重跑。';
      announce(state.error);
      this.schedulerKicks.get(runId)?.();
      return run;
    }
    const controller = this.nodeAborters.get(state);
    if (state.status !== 'running' || !controller || controller.signal.aborted) {
      throw new HttpError('步骤已结束或不在运行中', 409);
    }
    state.stopRequested = true;
    controller.abort();
    announce('正在停止此步骤，已发生的写入不会自动撤销。');
    return run;
  }

  async rerunFromNode(runId: string, startNodeId: string): Promise<WorkflowRun> {
    const run = this.getRun(runId);
    if (!run) {
      throw new Error('找不到对应的运行记录');
    }
    const workflow = run.workflow ?? loadWorkflow();
    const target = workflow.nodes.find((n) => n.id === startNodeId);
    if (!target) {
      throw new Error(`不存在节点：${startNodeId}`);
    }
    if (target.kind === 'human_input') {
      throw new Error('「说出需求」为起点节点，请新建任务或从「主控」节点重跑');
    }

    while (this.activePromises.has(runId)) {
      this.abortAllForRun(runId);
      await this.activePromises.get(runId);
    }

    // Find startNodeId + all downstream dependents via BFS
    const toReset = new Set<string>([startNodeId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of workflow.nodes) {
        if (toReset.has(n.id)) continue;
        if (n.dependsOn.some((dep) => toReset.has(dep))) {
          toReset.add(n.id);
          changed = true;
        }
      }
    }

    run.deliveryApproval = undefined;
    run.deliveryCheck = undefined;
    for (const nid of toReset) {
      run.nodes[nid] = {
        nodeId: nid,
        controlId: crypto.randomUUID(),
        status: 'idle',
        output: '',
        logs: [`已重置节点，准备从「${target.title}」重新执行...`],
      };
    }

    run.status = 'running';
    this.emitUpdate(run, {
      type: 'run_started',
      nodeId: startNodeId,
      message: `从节点「${target.title}」起重新执行（共重置 ${toReset.size} 个节点）`,
    });

    void this.scheduleLoop(run.id);
    return run;
  }

  /** Wakes a running scheduler (a node finished, a gate was approved, a node was reset for rerun). */
  private schedulerKicks = new Map<string, () => void>();

  /**
   * Event-driven scheduler: a node starts as soon as all of its own dependencies are done, instead of
   * waiting for a whole "wave" to finish. A human gate only holds back its own downstream; other
   * branches keep running. A failed node blocks its dependents; independent branches continue.
   */
  private scheduleLoop(runId: string): void {
    if (this.activePromises.has(runId)) {
      this.schedulerKicks.get(runId)?.();
      return;
    }
    const aborter = new AbortController();
    this.registerAborter(runId, aborter);
    const task = Promise.resolve().then(() => this.runScheduler(runId, aborter));
    this.activePromises.set(runId, task);
  }

  private async runScheduler(runId: string, aborter: AbortController): Promise<void> {
    const inFlight = new Map<string, Promise<void>>();
    let pendingKick = false;
    let wake: (() => void) | null = null;
    const kick = () => {
      pendingKick = true;
      wake?.();
    };
    this.schedulerKicks.set(runId, kick);

    try {
      const workflow = this.getRun(runId)?.workflow ?? loadWorkflow();

      while (true) {
        const run = this.getRun(runId);
        if (!run || aborter.signal.aborted || run.status === 'aborted') {
          break;
        }

        {
          // Idle nodes whose existing dependencies are ALL completed/skipped (and not already started)
          const readyNodes = workflow.nodes.filter((node) => {
            const st = run.nodes[node.id];
            if (!st || (st.status !== 'idle' && st.status !== 'queued') || inFlight.has(node.id)) return false;
            const validDeps = (node.dependsOn || []).filter((depId) => Boolean(run.nodes[depId]));
            return validDeps.every((depId) => {
              const dep = run.nodes[depId];
              return dep && (dep.status === 'completed' || dep.status === 'skipped');
            });
          });

          if (readyNodes.length > 0) {
            const skipped = this.autoSkipReadyNodes(run, workflow, readyNodes);
            if (skipped > 0) continue; // skipping can unblock more nodes; re-evaluate right away

            // A gate pauses only its own branch
            for (const gate of readyNodes.filter((n) => n.kind === 'human_gate')) {
              const st = run.nodes[gate.id];
              st.status = 'waiting_approval';
              st.startedAt = new Date().toISOString();
              st.logs.push('已暂停，等待你在界面中对比双方案并「拍板」...');
              this.emitUpdate(run, {
                type: 'node_waiting',
                nodeId: gate.id,
                message: `等待人工「${gate.title}」确认`,
              });
            }

            const cap = modelCapOf(workflow);
            let runningModels = Array.from(inFlight.keys()).filter((id) => isModelKind(workflow.nodes.find((n) => n.id === id)?.kind)).length;
            for (const node of readyNodes.filter((n) => n.kind !== 'human_gate')) {
              if (isModelKind(node.kind)) {
                if (runningModels >= cap) {
                  // over the cap: wait in line; a finishing node kicks the loop and frees a slot
                  const st = run.nodes[node.id];
                  if (st.status !== 'queued') {
                    st.status = 'queued';
                    st.logs.push(`排队中：同时最多运行 ${cap} 个模型节点，等前面的完成后自动开始。`);
                    this.emitUpdate(run);
                  }
                  continue;
                }
                runningModels += 1;
              }
              const p = this.executeNode(run, node, aborter.signal)
                .catch((err) => {
                  const st = run.nodes[node.id];
                  if (st && st.status === 'running') {
                    st.status = 'failed';
                    st.error = err instanceof Error ? err.message : String(err);
                  }
                })
                .finally(() => {
                  inFlight.delete(node.id);
                  kick();
                });
              inFlight.set(node.id, p);
            }
          }
        }

        if (inFlight.size === 0) {
          // Nothing is running: settle the run's state and stop
          const now = Object.values(run.nodes);
          if (now.some((s) => s.status === 'failed')) {
            run.status = 'failed';
            this.emitUpdate(run, {
              type: 'run_failed',
              message: '部分节点失败；不受影响的分支可继续。请查看日志后重跑失败步骤。',
            });
          } else if (now.some((s) => s.status === 'waiting_approval')) {
            run.status = 'waiting_approval';
            this.emitUpdate(run);
          } else if (now.every((s) => s.status === 'completed' || s.status === 'skipped')) {
            run.status = 'completed';
            const wfName = run.workflow?.name || '当前工作流';
            const wfNodes = run.workflow?.nodes || [];
            const executableStates = now.filter((s) => {
              const cfg = wfNodes.find((n) => n.id === s.nodeId);
              return cfg && cfg.kind !== 'human_input';
            });
            const doneCount = executableStates.filter((s) => s.status === 'completed').length;
            const skippedCount = executableStates.filter((s) => s.status === 'skipped').length;
            const startedTimes = executableStates
              .map((s) => (s.startedAt ? Date.parse(s.startedAt) : NaN))
              .filter((t) => Number.isFinite(t));
            const totalSec =
              startedTimes.length > 0
                ? Math.max(1, Math.round((Date.now() - Math.min(...startedTimes)) / 1000))
                : undefined;
            const statsParts = [
              `完成 **${doneCount}** 步`,
              skippedCount > 0 ? `跳过 ${skippedCount} 步` : '',
              totalSec !== undefined ? `总耗时 **${totalSec}s**` : '',
            ].filter(Boolean);
            this.pushMessage(run, {
              role: 'system',
              senderId: 'system',
              senderName: '工作流助手',
              accentColor: '#10b981',
              stageTitle: '工作流完成',
              content: `✅ 工作流「**${wfName}**」已全部执行完成（${statsParts.join(' · ')}）。\n\n所有阶段产物已保存到本地，可在右侧「**产出**」标签页查看汇总或一键导出 Markdown 报告。`,
              logs: [],
              status: 'done',
            });
            this.emitUpdate(run, {
              type: 'run_completed',
              message: `工作流「${wfName}」执行完成（${statsParts.join(' · ')}）`,
            });
          } else {
            const blocked = now.filter((s) => s.status === 'idle' || s.status === 'queued').map((s) => s.nodeId);
            run.status = 'failed';
            this.emitUpdate(run, {
              type: 'run_failed',
              message: `没有可继续执行的节点，请检查依赖关系：${blocked.join('、')}`,
            });
          }
          break;
        }

        // Wait until a node finishes or someone kicks us (approval, rerun)
        if (!pendingKick) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
        wake = null;
        pendingKick = false;
      }
    } finally {
      if (inFlight.size > 0) await Promise.allSettled(Array.from(inFlight.values()));
      this.schedulerKicks.delete(runId);
      this.activePromises.delete(runId);
      this.unregisterAborter(runId, aborter);
    }
  }

  /** Skip ready nodes that are disabled or sit on an untaken condition branch. Returns how many were skipped. */
  private autoSkipReadyNodes(run: WorkflowRun, workflow: WorkflowDefinition, readyNodes: WorkflowNodeConfig[]): number {
    const autoSkipNodes = readyNodes.filter((n) => {
      if (n.enabled === false) return true;
      const validDeps = (n.dependsOn || []).filter((depId) => Boolean(run.nodes[depId]));
      if (validDeps.length === 0) return false;
      // Check incoming edges from condition nodes
      const incomingEdges = workflow.edges.filter((e) => e.target === n.id && validDeps.includes(e.source));
      const condEdges = incomingEdges.filter((e) => {
        const srcNode = workflow.nodes.find((x) => x.id === e.source);
        return srcNode?.kind === 'condition' && (e.sourceHandle === 'true' || e.sourceHandle === 'false');
      });
      if (condEdges.length > 0) {
        const anyMatched = condEdges.some((e) => run.nodes[e.source]?.branchResult === e.sourceHandle);
        if (!anyMatched) return true;
      }
      // If ALL parents were skipped due to conditional branching, propagate skip downstream
      const allParentsBranchSkipped = validDeps.every(
        (depId) => run.nodes[depId]?.status === 'skipped' && run.nodes[depId]?.output?.includes('条件分支未命中'),
      );
      return allParentsBranchSkipped;
    });
    if (autoSkipNodes.length > 0) {
      for (const dn of autoSkipNodes) {
        const st = run.nodes[dn.id];
        const isDisabled = dn.enabled === false;
        st.status = 'skipped';
        st.finishedAt = new Date().toISOString();
        st.output = isDisabled ? '（已设置为跳过此板块）' : '（条件分支未命中，自动跳过）';
        st.logs.push(
          isDisabled
            ? '用户已关闭此板块，自动跳过并继续下游。'
            : '上游条件分支未命中此路径，自动跳过。',
        );
        this.emitUpdate(run, {
          type: 'node_skipped',
          nodeId: dn.id,
          message: isDisabled ? `已跳过板块「${dn.title}」` : `条件分支未命中，跳过「${dn.title}」`,
        });
      }
    }
    return autoSkipNodes.length;
  }

  private renderTemplate(
    template: string,
    vars: {
      run: WorkflowRun;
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

  private findProvider(providers: ProviderConfig[], providerId: string): ProviderConfig {
    return (
      providers.find((p) => p.id === providerId) ||
      providers[0]
    );
  }

  private async executeNode(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
    signal: AbortSignal,
  ): Promise<void> {
    const state = run.nodes[node.id];
    const startMs = Date.now();
    state.status = 'running';
    state.controlId = crypto.randomUUID();
    state.startedAt = new Date().toISOString();
    state.activity = { updatedAt: state.startedAt };
    state.error = undefined;

    const providers = loadProviders();
    const isModelNode =
      node.kind === 'llm' ||
      node.kind === 'review_loop' ||
      node.kind === 'consensus' ||
      node.kind === 'debate';
    let actor: ReturnType<WorkflowEngine['resolveActor']> | undefined;
    let actorError = '';
    try {
      actor = isModelNode ? this.resolveActor(providers, node.providerId) : undefined;
    } catch (err) {
      actorError = err instanceof Error ? err.message : String(err);
    }

    const systemNodeLabel: Record<string, string> = {
      shell: 'Shell 命令',
      condition: '条件分支',
      file_read: '读取文件',
      file_write: '写入文件',
      http: 'HTTP / Webhook',
      delay: '延时等待',
      human: '人工',
    };

    const useMock =
      run.executionMode === 'mock' || Boolean(!actor?.isConnectedAgent && actor?.provider?.forceMock);
    state.providerUsed = actor ? actor.shortName : systemNodeLabel[node.kind] || node.providerId || '系统';
    state.usedMock = isModelNode ? useMock : false;

    const connHint = actor?.isConnectedAgent
      ? agentHub.getConnectionHint(actor.id)
      : 'auto';
    const isManualAgent =
      !useMock &&
      Boolean(actor?.isConnectedAgent) &&
      (connHint === 'manual' || connHint === 'reconnecting' || connHint === 'bridge');

    const chatMsg = this.pushMessage(run, {
      role: 'assistant',
      senderId: actor?.id || node.kind,
      senderName: actor?.shortName || state.providerUsed,
      avatar: actor?.avatar,
      accentColor: actor?.accentColor || '#475569',
      stageId: node.id,
      stageTitle: node.title,
      content: '',
      logs: [],
      wakePrompt: isManualAgent && actor
        ? agentHub.buildWakePrompt(actor.id)
        : undefined,
      status: 'streaming',
    });

    const onNodeClaimed = (via?: 'wait' | 'pull' | 'progress' | 'bridge') => {
      chatMsg.wakePrompt = undefined;
      chatMsg.bridgeTaskId = undefined;
      chatMsg.bridgeDirectPrompt = undefined;
      const suffix = via === 'bridge' ? '文件桥接 · 已回执' : '已接单 · 生成中';
      chatMsg.stageTitle = `${node.title} · ${suffix}`;
      this.appendNodeLog(run, node.id, `[${state.providerUsed}] ${suffix}`);
      this.emitUpdate(run);
    };

    const onNodeDispatched = (meta: {
      taskId: string;
      taskFilePath: string;
      replyMdPath: string;
      directPrompt: string;
    }) => {
      chatMsg.bridgeTaskId = meta.taskId;
      chatMsg.bridgeDirectPrompt = meta.directPrompt;
      this.emitUpdate(run);
    };

    let usedActor = actor;
    const nodeAborter = new AbortController();
    this.messageAborters.set(chatMsg.id, nodeAborter);
    const forwardAbort = () => nodeAborter.abort();
    if (signal.aborted) {
      nodeAborter.abort();
    } else {
      signal.addEventListener('abort', forwardAbort, { once: true });
    }
    const nodeSignal = nodeAborter.signal;
    this.nodeAborters.set(state, nodeAborter);

    this.emitUpdate(run, {
      type: 'node_started',
      nodeId: node.id,
      message: `开始执行「${node.title}」（${state.providerUsed}）`,
    });

    try {
      if (actorError) throw new Error(actorError);
      if (node.kind === 'review_loop') {
        await this.executeReviewLoop(run, node, providers, useMock, nodeSignal);
      } else if (node.kind === 'debate') {
        await this.executeDebateNode(run, node, providers, useMock, nodeSignal);
      } else if (node.kind === 'consensus' && actor) {
        await this.executeConsensusNode(run, node, actor, useMock, nodeSignal);
      } else if (node.kind === 'shell') {
        await this.executeShellNode(run, node, useMock, nodeSignal);
      } else if (node.kind === 'condition') {
        await this.executeConditionNode(run, node);
      } else if (node.kind === 'file_read') {
        await this.executeFileReadNode(run, node);
      } else if (node.kind === 'file_write') {
        await this.executeFileWriteNode(run, node, useMock);
      } else if (node.kind === 'http') {
        await this.executeHttpNode(run, node, useMock, nodeSignal);
      } else if (node.kind === 'delay') {
        await this.executeDelayNode(run, node, useMock, nodeSignal);
      } else if (actor) {
        // The current request is immutable. A note sent while running adds one
        // explicit follow-up before this scheduler slot can release its descendants.
        const runRound = () => this.runModelNodeWithRecovery(
          run,
          node,
          actor,
          providers,
          useMock,
          nodeSignal,
          onNodeClaimed,
          onNodeDispatched,
          (next) => {
            chatMsg.senderId = next.id;
            chatMsg.senderName = next.shortName;
            chatMsg.avatar = next.avatar;
            chatMsg.accentColor = next.accentColor;
          },
        );
        for (;;) {
          nodeSignal.throwIfAborted();
          if (state.steeringNote) {
            state.steeringApplied = state.steeringNote;
            state.steeringNote = undefined;
            state.controlId = crypto.randomUUID();
            this.appendNodeLog(run, node.id, '已将新方向加入本轮模型请求。');
            this.emitUpdate(run);
          }
          usedActor = await runRound();
          nodeSignal.throwIfAborted();
          if (!state.steeringNote) break;
          // Account for the completed call separately; the final one is handled below.
          const key = run.id + ':' + node.id;
          const usage = this.nodeExactUsage.get(key) || normalizeTokenUsage(undefined,
            { inputText: run.requirement + (node.promptTemplate || ''), outputText: state.output }, 'estimated');
          this.nodeExactUsage.delete(key);
          if (!useMock) recordMemberUsage(usedActor.id, usage);
          this.appendNodeLog(run, node.id, '本轮已结束，按留言追加一轮，暂不启动下游。');
        }
      }

      nodeSignal.throwIfAborted();
      state.status = 'completed';
      state.finishedAt = new Date().toISOString();
      state.durationMs = Date.now() - startMs;
      chatMsg.wakePrompt = undefined;
      chatMsg.bridgeTaskId = undefined;
      chatMsg.bridgeDirectPrompt = undefined;
      chatMsg.stageTitle = node.title;
      chatMsg.status = 'done';
      chatMsg.content = state.output;
      chatMsg.logs = [...state.logs];
      chatMsg.commandPreview = state.commandPreview;
      chatMsg.durationMs = state.durationMs;
      this.promoteMessageToActualOrder(run, chatMsg);
      if (usedActor && isModelNode && state.output) {
        // exact usage reported by the CLI / API when we have it, otherwise a labelled estimate
        const exact = this.nodeExactUsage.get(`${run.id}:${node.id}`);
        this.nodeExactUsage.delete(`${run.id}:${node.id}`);
        const nodeUsage =
          exact ||
          normalizeTokenUsage(
            undefined,
            { inputText: `${run.requirement || ''}\n${node.promptTemplate || ''}`, outputText: state.output },
            'estimated',
          );
        if (state.modelUsed) nodeUsage.model = state.modelUsed;
        chatMsg.usage = nodeUsage;
        if (!useMock) {
          recordMemberUsage(usedActor.id, nodeUsage);
          autoRefreshBalance(usedActor.id);
        }
      }
      saveArtifact(run.id, `${node.id}.md`, state.output);

      this.emitUpdate(run, {
        type: 'node_completed',
        nodeId: node.id,
        message: `完成「${node.title}」（耗时 ${(state.durationMs / 1000).toFixed(1)}s）`,
      });
    } catch (err) {
      chatMsg.wakePrompt = undefined;
      chatMsg.bridgeTaskId = undefined;
      chatMsg.bridgeDirectPrompt = undefined;
      if (nodeSignal.aborted) {
        state.status = 'failed';
        state.finishedAt = new Date().toISOString();
        state.durationMs = Date.now() - startMs;
        state.stopped = !signal.aborted;
        state.stopRequested = false;
        state.controlId = crypto.randomUUID();
        state.error = signal.aborted ? '已被手动终止' : '本步骤已停止；下游等待重跑。已发生的写入或外部操作不会自动撤销。';
        chatMsg.status = 'error';
        chatMsg.content = state.error;
        chatMsg.durationMs = state.durationMs;
        this.appendNodeLog(run, node.id, state.error);
        this.emitUpdate(run, { type: 'node_failed', nodeId: node.id, message: '「' + node.title + '」' + state.error });
        return;
      }
      state.status = 'failed';
      state.finishedAt = new Date().toISOString();
      state.durationMs = Date.now() - startMs;
      state.error = runtimeText(err instanceof Error ? err.message : String(err));
      this.appendNodeLog(run, node.id, `[ERROR] ${state.error}`);
      chatMsg.status = 'error';
      chatMsg.content = `执行失败：${state.error}`;
      chatMsg.logs = [...state.logs];
      chatMsg.durationMs = state.durationMs;

      this.emitUpdate(run, {
        type: 'node_failed',
        nodeId: node.id,
        message: `「${node.title}」执行失败：${state.error.slice(0, 100)}`,
      });
    } finally {
      signal.removeEventListener('abort', forwardAbort);
      this.nodeAborters.delete(state);
      this.nodeExactUsage.delete(run.id + ':' + node.id);
      this.messageAborters.delete(chatMsg.id);
    }
  }

  private async executeLlmNode(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
    actor: {
      id: string;
      shortName: string;
      accentColor: string;
      isConnectedAgent: boolean;
      provider?: ProviderConfig;
    },
    useMock: boolean,
    signal: AbortSignal,
    onClaimed?: (via?: 'wait' | 'pull' | 'progress' | 'bridge') => void,
    onDispatched?: (meta: {
      taskId: string;
      taskFilePath: string;
      replyMdPath: string;
      directPrompt: string;
    }) => void,
  ): Promise<void> {
    const state = run.nodes[node.id];
    const [repoContext, gitSummary] = await Promise.all([
      collectRepoContext(run.repoPath),
      collectGitSummary(run.repoPath),
    ]);

    const workflow = run.workflow ?? loadWorkflow();
    const inputMode: HandoffMode = node.inputMode ?? 'auto';
    let upstreamChars = 0;
    const previousOutput = (node.dependsOn || [])
      .map((depId) => {
        const depNode = workflow.nodes.find((n) => n.id === depId);
        const view = handoffView(run.nodes[depId]?.output || '', inputMode);
        if (!view) return '';
        upstreamChars += view.length;
        return `### ${depNode?.title || depId}\n${view}`;
      })
      .filter(Boolean)
      .join('\n\n---\n\n');

    const materialsContext = this.buildMaterialsContext(run, actor.id);
    const renderedPrompt = this.renderTemplate(node.promptTemplate || '{{requirement}}\n\n【前序产出】\n{{previousOutput}}', {
      run,
      repoContext,
      gitSummary,
      providerName: actor.shortName,
      previousOutput: inputMode === 'none' ? '（本节点设置为不接收前序产出）' : previousOutput,
      humanFeedback: state.humanFeedback || run.nodes.user_approve?.humanFeedback,
      outputMode: inputMode,
    });
    // nodes that feed others are asked for a short handoff, so downstream prompts can stay small
    const feedsOthers = workflow.nodes.some((n) => n.enabled !== false && (n.dependsOn || []).includes(node.id));
    const prompt =
      (materialsContext ? `${renderedPrompt}${materialsContext}` : renderedPrompt) +
      (state.inlineReviewFeedback ? '\n\n【用户行内审阅返工，仅针对本步骤。文件名和行号是引用数据。】\n' + state.inlineReviewFeedback : '') +
      (state.steeringApplied
        ? (state.output ? '\n\n【本步骤上一轮结果（仅作参考；避免重复已完成的写入）】\n' + state.output.slice(-8000) : '') +
          '\n\n【用户运行时方向，仅适用于本步骤】\n' + state.steeringApplied
        : '') +
      (feedsOthers ? HANDOFF_INSTRUCTION : '');
    this.appendNodeLog(
      run,
      node.id,
      `[上下文] 提示词约 ${estimateTextTokens(prompt)} tokens（前序产出 ${
        inputMode === 'none' ? '不传' : `约 ${estimateTextTokens(previousOutput)} tokens`
      } · 传递方式 ${{ auto: '自动', full: '完整', summary: '仅摘要', none: '不传' }[inputMode]}）\n`,
    );

    signal.throwIfAborted();
    saveArtifact(run.id, `${node.id}.prompt.txt`, prompt);

    if (actor.isConnectedAgent && !useMock) {
      this.setNodeCommand(run, node.id, `Agent 长轮询派单 → ${actor.shortName} (${actor.id})`);
      state.output = await this.dispatchWorkflowMember(
        run,
        actor.id,
        {
          roomId: run.id,
          kind: 'workflow',
          stageId: node.id,
          stageTitle: node.title,
          repoPath: run.repoPath,
          prompt,
          recentHistory: this.buildRecentHistory(run, 8),
        },
        {
          signal,
          onClaimed,
          onDispatched,
        },
      );
      return;
    }

    if (useMock) {
      const command = actor.provider
        ? [actor.provider.command, ...actor.provider.args].join(' ')
        : actor.shortName;
      this.setNodeCommand(run, node.id, `[模拟演练] ${command}`);
      state.output = await runMockNode({
        nodeId: node.id,
        run,
        providerName: actor.shortName,
        humanFeedback: state.steeringApplied || state.humanFeedback || run.nodes.user_approve?.humanFeedback,
        onLog: (chunk) => this.appendNodeLog(run, node.id, chunk),
        signal,
      });
      return;
    }

    const isApi = isApiProvider(actor.provider);
    // Code-editing nodes get their own git worktree + branch; the user's checkout stays untouched.
    let worktree: NodeWorktree | undefined;
    if (node.codeEdits) {
      if (isApi) {
        this.appendNodeLog(run, node.id, '[工作区] API 模型不能直接改文件，本节点按普通文字回复运行\n');
      } else {
        try {
          // Retries and follow-ups must not delete a stopped invocation's uncommitted edits.
          worktree = await startPiece(run, node.id + '-' + state.controlId!.slice(0, 8));
          state.worktree = worktree;
          this.appendNodeLog(run, node.id, `[工作区] 已创建独立工作区：${worktree.path}，从本次运行协作分支的最新进度开始（含前面步骤的改动）\n`);
          this.emitUpdate(run);
        } catch (err) {
          this.appendNodeLog(
            run,
            node.id,
            `[工作区] ${err instanceof Error ? err.message : String(err)}；本节点不改文件，只输出文字\n`,
          );
        }
      }
    }

    signal.throwIfAborted();
    const res = isApi
      ? await runProviderApi(actor.provider!, prompt, {
          signal,
          ...this.workflowRunnerTrace(run, node.id),
        })
      : await runProviderCli(actor.provider!, prompt, {
          // steps that do not edit read the collaboration branch's progress
          cwd: worktree ? worktree.cwd : await readPathFor(run).catch(() => run.repoPath),
          allowEdits: Boolean(worktree),
          signal,
          ...this.workflowRunnerTrace(run, node.id),
        });
    this.setNodeCommand(run, node.id, res.commandPreview);
    state.output = res.output;
    if (res.usage) this.nodeExactUsage.set(`${run.id}:${node.id}`, res.usage);

    signal.throwIfAborted();
    if (worktree) {
      try {
        const done = await finalizeNodeWorktree(worktree, `${node.title}（${actor.shortName}）`);
        signal.throwIfAborted();
        const joined = await joinPiece(run, done);
        state.worktree = joined;
        // downstream nodes (review, fix…) see what changed, including the diff itself
        const diff = joined.filesChanged ? await pieceDiff(joined, 6000) : '';
        const fence = '```';
        state.output += joined.status === 'collab'
          ? `\n\n【代码改动 · 已并入协作分支，后面的步骤都在这个基础上继续】${joined.filesChanged} 个文件 +${joined.insertions} −${joined.deletions}\n${joined.files
              .slice(0, 30)
              .map((f) => `- ${f}`)
              .join('\n')}${diff ? `\n\n${fence}diff\n${diff}\n${fence}` : ''}`
          : joined.status === 'collab_conflict'
            ? `\n\n【代码改动 · 冲突】${joined.error}`
            : '\n\n【代码改动】本节点没有修改文件。';
        if (joined.status === 'collab') this.appendNodeLog(run, node.id, '[工作区] 已并入协作分支\n');
        else if (joined.status === 'collab_conflict') this.appendNodeLog(run, node.id, `[工作区] ${joined.error}\n`);
        this.emitUpdate(run);
      } catch (err) {
        this.appendNodeLog(run, node.id, `[工作区] 汇总改动失败：${err instanceof Error ? err.message : String(err)}\n`);
      }
    }
  }

  /** Exact token usage of the last model call per `${runId}:${nodeId}` (workflow nodes). */
  private nodeExactUsage = new Map<string, TokenUsage>();

  /**
   * Runs a model node with recovery: transient failures (timeouts, network, crashes) are retried with
   * back-off; quota / rate-limit / "cannot run" failures switch to the node's fallback member, and a
   * primary whose official subscription window is already used up is skipped up front.
   * Returns the member that actually produced the output.
   */
  private async runModelNodeWithRecovery(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
    primary: NodeActor,
    providers: ProviderConfig[],
    useMock: boolean,
    signal: AbortSignal,
    onClaimed: (via?: 'wait' | 'pull' | 'progress' | 'bridge') => void,
    onDispatched: (meta: { taskId: string; taskFilePath: string; replyMdPath: string; directPrompt: string }) => void,
    onSwitch: (actor: NodeActor) => void,
  ): Promise<NodeActor> {
    const state = run.nodes[node.id];
    // the node's own model / effort (same member, same subscription)
    const first = withModel(primary, node.model, node.effort);
    if (first.model) {
      this.appendNodeLog(run, node.id, `[模型] ${first.shortName} · ${first.model}${node.effort && node.effort !== 'default' ? ` · 思考 ${node.effort}` : ''}\n`);
    }
    state.modelUsed = first.model;
    state.providerUsed = actorLabel(first);

    // dry runs and external agents (their own app handles retries) run once, as before
    if (useMock || primary.isConnectedAgent) {
      await this.executeLlmNode(run, node, first, useMock, signal, onClaimed, onDispatched);
      return first;
    }
    const log = (line: string) => this.appendNodeLog(run, node.id, `[容错] ${line}\n`);
    const retries = Math.max(0, Math.min(3, Number(node.retries ?? 1) || 0));
    const candidates: NodeActor[] = [first];
    if (node.downgradeModel && node.downgradeModel !== first.model) {
      candidates.push(withModel(primary, node.downgradeModel, node.effort));
    }
    if (node.fallbackProviderId && node.fallbackProviderId !== primary.id) {
      try {
        candidates.push(this.resolveActor(providers, node.fallbackProviderId));
      } catch {
        log(`备用成员「${node.fallbackProviderId}」不存在，跳过`);
      }
    }

    let lastErr: unknown;
    for (let ci = 0; ci < candidates.length; ci++) {
      const actor = candidates[ci];
      const next = candidates[ci + 1];
      const usedUp = next ? subscriptionUsedUp(actor.id) : null;
      if (usedUp !== null) {
        // a used-up window covers every model of that subscription: jump past all of them
        const key = actor.provider ? subscriptionKeyOf(actor.provider) : `member:${actor.id}`;
        let skip = ci + 1;
        while (skip < candidates.length && candidates[skip].provider && subscriptionKeyOf(candidates[skip].provider!) === key) skip++;
        if (skip >= candidates.length) {
          log(`${actorLabel(actor)} 的订阅额度已用 ${usedUp}%，同订阅没有其他可用模型，仍尝试运行`);
        } else {
          log(`${actorLabel(actor)} 的订阅额度已用 ${usedUp}%，直接改用 ${actorLabel(candidates[skip])}`);
          ci = skip - 1;
          continue;
        }
      }
      if (ci > 0) {
        state.providerUsed = actorLabel(actor);
        state.modelUsed = actor.model;
        onSwitch(actor);
        this.emitUpdate(run);
      }
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          await this.executeLlmNode(run, node, actor, false, signal, onClaimed, onDispatched);
          return actor;
        } catch (err) {
          if (signal.aborted) throw err;
          lastErr = err;
          // the useful reason (e.g. "429 rate limit") is often on the line after "exit code 1"
          const msg = (err instanceof Error ? err.message : String(err))
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .join(' · ')
            .slice(0, 200);
          const kind = classifyModelFailure(err);
          if (kind !== 'transient') {
            log(`${actorLabel(actor)} ${kind === 'quota' ? '额度不足或被限流' : '无法运行'}：${msg}`);
            break;
          }
          if (attempt < retries) {
            const waitSec = [5, 15, 30][attempt] ?? 30;
            log(`${actor.shortName} 第 ${attempt + 1} 次失败（${msg}），${waitSec}s 后自动重试`);
            this.emitUpdate(run);
            await abortableSleep(waitSec * 1000, signal);
          } else {
            log(
              retries > 0
                ? `${actor.shortName} 重试 ${retries} 次后仍失败：${msg}`
                : `${actor.shortName} 失败（这个节点没开自动重试）：${msg}`,
            );
          }
        }
      }
      if (next) {
        log(
          next.id === actor.id
            ? `降级到同订阅的 ${next.model}`
            : `改用备用模型 ${actorLabel(next)}`,
        );
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? '没有可用的模型'));
  }

  async messageWorktreeDiff(runId: string, msgId: string): Promise<string> {
    const wt = this.getRun(runId)?.messages.find((m) => m.id === msgId)?.worktree;
    if (!wt || wt.status === 'empty') throw new Error('这条回复没有改动');
    return worktreeDiff(wt);
  }

  async resolveMessageWorktree(runId: string, msgId: string, action: 'merge' | 'discard'): Promise<WorkflowRun> {
    const run = this.getRun(runId);
    const msg = run?.messages.find((m) => m.id === msgId);
    if (!run || !msg?.worktree || msg.worktree.status === 'empty') throw new Error('这条回复没有改动');
    if (msg.worktree.status === 'merged' || msg.worktree.status === 'discarded' || msg.worktree.status === 'reverted') {
      throw new Error('这些改动已经处理过了');
    }
    if (msg.worktree.status === 'collab') {
      // already on the collaboration branch: the only action is taking it back out
      if (action === 'merge') throw new Error('这条改动已在协作分支上：用会话上方的「应用到工作区」一次写进工作区');
      msg.worktree = await revertPiece(run, msg.worktree, `${msg.senderName} 的回复`);
      msg.logs.push('[改文件] 已从协作分支撤回这条回复的改动');
      this.emitUpdate(run);
      return run;
    }
    msg.worktree =
      action === 'merge' ? await mergeNodeWorktree(msg.worktree) : await discardNodeWorktree(msg.worktree);
    msg.logs.push(
      msg.worktree.status === 'merged'
        ? `[改文件] 已合并到当前分支（${msg.worktree.branch}）`
        : msg.worktree.status === 'discarded'
          ? '[改文件] 已丢弃'
          : '[改文件] 合并有冲突，已撤回，工作区保持原样',
    );
    this.emitUpdate(run);
    return run;
  }

  /** The room's collaboration branch: all members' changes on top of the workspace. */
  async collabBranchDiff(runId: string, expected?: DeliveryRevision): Promise<string> {
    const run = this.getRun(runId);
    const c = run?.collab;
    if (run && expected) await assertCurrentDelivery(run, expected);
    if (!c || c.status !== 'active') throw new Error('这个会话没有进行中的协作分支');
    const diff = await collabDiff({ ...c });
    if (run && expected) await assertCurrentDelivery(run, expected);
    return diff;
  }

  async inlineReviewDiff(runId: string, expected: DeliveryRevision): Promise<{ diff: string; digest: string }> {
    const diff = await this.collabBranchDiff(runId, expected);
    return { diff, digest: crypto.createHash('sha256').update(diff).digest('hex') };
  }

  async rejectInlineReview(runId: string, expected: DeliveryRevision, digest: string, entries: unknown): Promise<WorkflowRun> {
    const run = this.getRun(runId);
    if (!run?.workflow || run.status !== 'completed' || run.executionMode !== 'real') {
      throw new Error('只有已完成的真实工作流可以按差异打回');
    }
    if (!Array.isArray(entries) || !entries.length || entries.length > 8) throw new Error('请选择 1 至 8 条批注');
    const viewed = await this.inlineReviewDiff(runId, expected);
    if (digest !== viewed.digest) throw new Error('差异内容已变化，请刷新后重新选择批注');
    const anchors = diffAnchors(viewed.diff);
    const comments = (entries as Array<Partial<InlineReviewComment> | null>).map((c): InlineReviewComment => {
      if (!c || !Number.isInteger(c.row) || typeof c.nodeId !== 'string' || typeof c.text !== 'string' ||
          !c.text.trim() || c.text.length > 1000) throw new Error('无效批注，每条最多 1000 字');
      const anchor = anchors.get(c.row!);
      if (!anchor) throw new Error('请选择文件、变更块、增加行或删除行');
      const node = run.workflow!.nodes.find((n) => n.id === c.nodeId);
      if (!node || node.kind !== 'llm' || node.enabled === false || run.nodes[node.id]?.status !== 'completed') {
        throw new Error('请选择一个已经完成的模型步骤作为返工起点');
      }
      return { row: anchor.row, nodeId: node.id, text: c.text.trim(), anchor };
    });
    await assertCurrentDelivery(run, expected);
    if (run.status !== 'completed' || this.activePromises.has(runId)) throw new Error('运行状态已变化，请刷新');
    const byNode = new Map<string, InlineReviewComment[]>();
    for (const c of comments) byNode.set(c.nodeId, [...(byNode.get(c.nodeId) ?? []), c]);
    const reset = new Set(byNode.keys());
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of run.workflow.nodes) {
        if (!reset.has(n.id) && n.dependsOn.some((dep) => reset.has(dep))) {
          reset.add(n.id);
          grew = true;
        }
      }
    }
    const history = run.inlineReviews ?? [];
    run.inlineReviews = [...history.slice(-19), {
      id: crypto.randomBytes(10).toString('hex'), revision: expected, comments, submittedAt: new Date().toISOString(),
    }];
    run.deliveryApproval = undefined;
    run.deliveryCheck = undefined;
    for (const nodeId of reset) {
      const notes = byNode.get(nodeId);
      run.nodes[nodeId] = {
        nodeId, controlId: crypto.randomUUID(), status: 'idle', output: '', logs: ['已从行内审阅发起返工'],
        ...(notes ? { inlineReviewFeedback: JSON.stringify({
          reviewedCommit: expected.commit,
          comments: notes.map(({ anchor, text }) => ({ file: anchor.file, kind: anchor.kind, before: anchor.before, after: anchor.after, text })),
        }, null, 2) } : {}),
      };
    }
    run.status = 'running';
    this.emitUpdate(run, { type: 'run_started', message: `已提交 ${comments.length} 条批注，仅重跑选中步骤及其下游（${reset.size} 步）` });
    void this.scheduleLoop(run.id);
    return run;
  }

  async compareInlineReview(runId: string, batchId: string, expected: DeliveryRevision): Promise<string> {
    const run = this.getRun(runId);
    const previous = run?.inlineReviews?.find((batch) => batch.id === batchId);
    if (!run?.collab || !previous || previous.revision.branch !== expected.branch) throw new Error('找不到可对比的历史返工');
    await assertCurrentDelivery(run, expected);
    const diff = await collabDiff({ ...run.collab }, previous.revision.commit);
    await assertCurrentDelivery(run, expected);
    return diff;
  }

  setWorkflowPreview(runId: string, preview: string): WorkflowRun {
    const run = this.getRun(runId);
    if (!run?.workflow) throw new Error('找不到该工作流运行');
    const value = preview.trim();
    if (value) {
      let url: URL;
      try { url = new URL(value); } catch { throw new Error('请输入完整的 HTTP(S) 预览地址'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || value.length > 2048) {
        throw new Error('预览仅支持不含账号密码的 HTTP(S) 地址');
      }
      run.previewUrl = url.href;
    } else {
      run.previewUrl = undefined;
    }
    this.emitUpdate(run);
    return run;
  }

  async verifyDelivery(runId: string, expected: DeliveryRevision): Promise<WorkflowRun> {
    const run = this.getRun(runId);
    if (!run || run.status !== 'completed' || !run.workflow || run.executionMode !== 'real') {
      throw new Error('只有真实且已完成的工作流可验证交付');
    }
    await assertCurrentDelivery(run, expected);
    const command = run.checkCommand;
    if (!command.trim()) throw new Error('未配置检查命令');
    const worktree = await createNodeWorktree(run.repoPath, run.id, `delivery-check-${crypto.randomBytes(5).toString('hex')}`, { base: expected.commit });
    let status: 'passed' | 'failed' = 'failed';
    let output = '';
    try {
      const result = await runShellCommand(command, worktree.cwd, { timeoutSec: 120 });
      status = 'passed';
      output = result.output;
    } catch (error) {
      output = error instanceof Error ? error.message : String(error);
    } finally {
      await discardNodeWorktree(worktree);
    }
    await assertCurrentDelivery(run, expected);
    if (run.status !== 'completed' || run.checkCommand !== command) throw new Error('检查期间工作流已变化，请重试');
    run.deliveryCheck = { revision: expected, command, status, output: output.slice(-12_000), finishedAt: new Date().toISOString() };
    this.emitUpdate(run);
    return run;
  }

  async approveDelivery(runId: string, expected: DeliveryRevision): Promise<WorkflowRun> {
    const run = this.getRun(runId);
    if (!run || run.executionMode !== 'real') throw new Error('没有可验收的真实工作流');
    await approveCollab(run, expected);
    this.emitUpdate(run);
    return run;
  }

  async resolveCollabBranch(runId: string, action: 'apply' | 'discard', requireApproval = false): Promise<WorkflowRun> {
    const run = this.getRun(runId);
    if (!run) throw new Error('找不到对应的聊天室');
    const c = action === 'apply' ? await applyCollab(run, requireApproval) : await discardCollab(run);
    // pieces still marked as on the branch are settled with it
    const settle = (wt?: NodeWorktree) => (wt && wt.status === 'collab' ? { ...wt, status: action === 'apply' ? ('merged' as const) : ('discarded' as const) } : wt);
    for (const m of run.messages) m.worktree = settle(m.worktree);
    for (const st of Object.values(run.nodes)) st.worktree = settle(st.worktree);
    this.pushMessage(run, {
      role: 'system',
      senderId: 'system',
      senderName: '系统',
      accentColor: '#64748b',
      content:
        action === 'discard'
          ? '已丢弃本会话的协作分支，工作区没有变化。'
          : c.conflicts?.length
            ? `已把协作分支的改动写进工作区（未提交）。这些文件和你的改动冲突，里面留了冲突标记，请手动处理：${c.conflicts.join('、')}`
            : `已把协作分支的改动写进工作区（${c.filesChanged} 个文件，未提交），可以在工作区面板里检查后提交。`,
      logs: [],
      status: 'done',
    });
    this.emitUpdate(run);
    return run;
  }

  async nodeWorktreeDiff(runId: string, nodeId: string): Promise<string> {
    const wt = this.getRun(runId)?.nodes[nodeId]?.worktree;
    if (!wt) throw new Error('这个节点没有独立工作区');
    return worktreeDiff(wt);
  }

  async resolveNodeWorktree(runId: string, nodeId: string, action: 'merge' | 'discard'): Promise<WorkflowRun> {
    const run = this.getRun(runId);
    const state = run?.nodes[nodeId];
    if (!run || !state?.worktree) throw new Error('这个节点没有独立工作区');
    if (state.worktree.status === 'merged' || state.worktree.status === 'discarded' || state.worktree.status === 'reverted') {
      throw new Error('这个工作区已经处理过了');
    }
    if (state.worktree.status === 'collab') {
      if (action === 'merge') throw new Error('这一步的改动已在协作分支上：用会话上方的「应用到工作区」一次写进工作区');
      state.worktree = await revertPiece(run, state.worktree, nodeId);
      this.appendNodeLog(run, nodeId, '[工作区] 已从协作分支撤回这一步的改动\n');
      this.emitUpdate(run);
      return run;
    }
    state.worktree =
      action === 'merge' ? await mergeNodeWorktree(state.worktree) : await discardNodeWorktree(state.worktree);
    const label =
      state.worktree.status === 'merged'
        ? '已合并到当前分支'
        : state.worktree.status === 'discarded'
          ? '已丢弃'
          : '合并有冲突，已撤回，你的仓库保持原样';
    this.appendNodeLog(run, nodeId, `[工作区] ${label}（分支 ${state.worktree.branch}）\n`);
    this.emitUpdate(run);
    return run;
  }

  private async executeShellNode(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
    useMock: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    const state = run.nodes[node.id];

    // Safety guard for merge_pr and deploy when toggle is off
    if (node.id === 'merge_pr' && !run.autoMergeEnabled) {
      this.setNodeCommand(run, node.id, '[安全保护] 自动合并开关未开启');
      state.output = await runMockNode({
        nodeId: 'merge_pr',
        run,
        onLog: (chunk) => this.appendNodeLog(run, node.id, chunk),
        signal,
      });
      return;
    }

    if (node.id === 'deploy' && (!run.autoDeployEnabled || !run.deployCommand.trim())) {
      this.setNodeCommand(run, node.id, '[安全保护] 自动发布开关未开启或未配置发布命令');
      state.output = await runMockNode({
        nodeId: 'deploy',
        run,
        onLog: (chunk) => this.appendNodeLog(run, node.id, chunk),
        signal,
      });
      return;
    }

    if (useMock) {
      this.setNodeCommand(run, node.id, `[模拟演练] ${node.shellCommand || 'shell'}`);
      state.output = await runMockNode({
        nodeId: node.id,
        run,
        onLog: (chunk) => this.appendNodeLog(run, node.id, chunk),
        signal,
      });
      return;
    }

    const renderedCmd = this.renderTemplate(node.shellCommand || 'echo ok', {
      run,
      repoContext: '',
      gitSummary: '',
    }).trim();

    if (!renderedCmd) {
      state.output = '（未配置检查命令，已跳过）';
      return;
    }

    this.setNodeCommand(run, node.id, renderedCmd);
    const res = await runShellCommand(renderedCmd, run.repoPath, {
      signal,
      onLog: (chunk) => this.appendNodeLog(run, node.id, chunk),
    });
    state.output = res.output;
  }

  private async executeReviewLoop(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
    providers: ProviderConfig[],
    useMock: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    const state = run.nodes[node.id];
    const maxRounds = node.maxRounds ?? 2;
    const reviewer = this.resolveActor(providers, node.providerId);
    const fixer = this.resolveActor(providers, node.fixProviderId || node.providerId);
    state.maxRounds = maxRounds;
    let reviewTarget = this.getUpstreamOutput(run, node);

    const transcript: string[] = [];

    for (let round = 1; round <= maxRounds; round++) {
      state.round = round;
      this.appendNodeLog(
        run,
        node.id,
        `=== 开始第 ${round} / ${maxRounds} 轮代码审查（${reviewer.shortName}） ===`,
      );

      const [repoContext, gitSummary] = await Promise.all([
        collectRepoContext(run.repoPath),
        collectGitSummary(run.repoPath),
      ]);

      const prompt = this.renderTemplate(node.promptTemplate || '', {
        run,
        repoContext,
        gitSummary,
        providerName: reviewer.shortName,
        previousOutput: reviewTarget,
        round,
        maxRounds,
      });

      let reviewOutput: string;
      if (reviewer.isConnectedAgent && !useMock) {
        this.setNodeCommand(run, node.id, `Agent 审查派单 → ${reviewer.shortName} (轮次 ${round}/${maxRounds})`);
        reviewOutput = await this.dispatchWorkflowMember(
          run,
          reviewer.id,
          {
            roomId: run.id,
            kind: 'workflow',
            stageId: node.id,
            stageTitle: `${node.title} · 第${round}轮`,
            repoPath: run.repoPath,
            prompt,
          },
          { signal },
        );
      } else if (useMock || reviewer.provider?.forceMock) {
        const command = reviewer.provider
          ? [reviewer.provider.command, ...reviewer.provider.args].join(' ')
          : reviewer.shortName;
        this.setNodeCommand(run, node.id, `[模拟演练] ${command} (轮次 ${round}/${maxRounds})`);
        reviewOutput = await runMockNode({
          nodeId: 'code_review',
          run,
          providerName: reviewer.shortName,
          round,
          onLog: (c) => this.appendNodeLog(run, node.id, c),
          signal,
        });
      } else {
        saveArtifact(run.id, `${node.id}.r${round}.prompt.txt`, prompt);
        const res = isApiProvider(reviewer.provider)
          ? await runProviderApi(reviewer.provider!, prompt, {
              signal,
              ...this.workflowRunnerTrace(run, node.id),
            })
          : await runProviderCli(reviewer.provider!, prompt, {
              cwd: await readPathFor(run).catch(() => run.repoPath),
              signal,
              ...this.workflowRunnerTrace(run, node.id),
            });
        this.setNodeCommand(run, node.id, res.commandPreview);
        reviewOutput = res.output;
      }

      transcript.push(`## 第 ${round} 轮审查（${reviewer.shortName}）\n\n${reviewOutput}`);

      const needsChanges =
        /VERDICT:\s*CHANGES_REQUESTED/i.test(reviewOutput) &&
        !/VERDICT:\s*PASS/i.test(reviewOutput);

      if (!needsChanges) {
        this.appendNodeLog(run, node.id, `第 ${round} 轮审查通过（PASS）。`);
        break;
      }

      if (round >= maxRounds) {
        this.appendNodeLog(
          run,
          node.id,
          `已达最大审查轮次（${maxRounds} 轮），将汇总当前审查意见继续。`,
        );
        break;
      }

      // Run fixer before next round
      this.appendNodeLog(
        run,
        node.id,
        `第 ${round} 轮审查要求修改，正在通知 ${fixer.shortName} 自动修复...`,
      );

      const fixPrompt = this.renderTemplate(node.fixPromptTemplate || '', {
        run,
        repoContext,
        gitSummary,
        providerName: fixer.shortName,
        previousOutput: reviewTarget,
        round,
        maxRounds,
        reviewFeedback: reviewOutput,
      });

      let fixOutput: string;
      if (fixer.isConnectedAgent && !useMock) {
        this.setNodeCommand(run, node.id, `Agent 修复派单 → ${fixer.shortName}`);
        fixOutput = await this.dispatchWorkflowMember(
          run,
          fixer.id,
          {
            roomId: run.id,
            kind: 'workflow',
            stageId: node.id,
            stageTitle: `${node.title} · 第${round}轮修复`,
            repoPath: run.repoPath,
            prompt: fixPrompt,
          },
          { signal },
        );
      } else if (useMock || fixer.provider?.forceMock) {
        fixOutput = await runMockNode({
          nodeId: 'code_review_fix',
          run,
          providerName: fixer.shortName,
          round,
          onLog: (c) => this.appendNodeLog(run, node.id, c),
          signal,
        });
      } else {
        const fixRes = isApiProvider(fixer.provider)
          ? await runProviderApi(fixer.provider!, fixPrompt, {
              signal,
              ...this.workflowRunnerTrace(run, node.id),
            })
          : await runProviderCli(fixer.provider!, fixPrompt, {
              cwd: await readPathFor(run).catch(() => run.repoPath),
              signal,
              ...this.workflowRunnerTrace(run, node.id),
            });
        fixOutput = fixRes.output;
      }

      transcript.push(`## 第 ${round} 轮自动修复（${fixer.shortName}）\n\n${fixOutput}`);
      if (fixOutput.trim()) reviewTarget = fixOutput;
    }

    state.output = transcript.join('\n\n---\n\n');
  }

  private getUpstreamOutput(run: WorkflowRun, node: WorkflowNodeConfig): string {
    const workflow = run.workflow ?? loadWorkflow();
    return (node.dependsOn || [])
      .map((depId) => {
        const depNode = workflow.nodes.find((n) => n.id === depId);
        const out = run.nodes[depId]?.output?.trim();
        if (!out) return '';
        return `### ${depNode?.title || depId}\n${out}`;
      })
      .filter(Boolean)
      .join('\n\n---\n\n');
  }

  private async runActorOnce(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
    actor: ReturnType<WorkflowEngine['resolveActor']>,
    prompt: string,
    stageLabel: string,
    useMock: boolean,
    signal: AbortSignal,
  ): Promise<string> {
    if (actor.isConnectedAgent && !useMock) {
      this.setNodeCommand(run, node.id, `Agent 派单 → ${actor.shortName}`);
      return this.dispatchWorkflowMember(
        run,
        actor.id,
        {
          roomId: run.id,
          kind: 'workflow',
          stageId: node.id,
          stageTitle: stageLabel,
          repoPath: run.repoPath,
          prompt,
          recentHistory: this.buildRecentHistory(run, 8),
        },
        { signal },
      );
    }
    if (useMock || actor.provider?.forceMock) {
      this.setNodeCommand(run, node.id, `[模拟演练] ${actor.shortName}`);
      return runMockNode({
        nodeId: node.id,
        run,
        providerName: actor.shortName,
        onLog: (c) => this.appendNodeLog(run, node.id, c),
        signal,
      });
    }
    const res = isApiProvider(actor.provider)
      ? await runProviderApi(actor.provider!, prompt, {
          signal,
          ...this.workflowRunnerTrace(run, node.id),
        })
      : await runProviderCli(actor.provider!, prompt, {
          cwd: await readPathFor(run).catch(() => run.repoPath),
          signal,
          ...this.workflowRunnerTrace(run, node.id),
        });
    return res.output;
  }

  private async executeConsensusNode(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
    actor: ReturnType<WorkflowEngine['resolveActor']>,
    useMock: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    const state = run.nodes[node.id];
    const previousOutput = this.getUpstreamOutput(run, node);
    const defaultTpl = `你是多模型汇总与投票裁判（当前模型：{{providerName}}）。请对比上游各路模型的输出，按「共识点 / 分歧点 / 评分对比表 / 最终采纳结论」给出客观清晰的综合结论。\n\n【用户需求】\n{{requirement}}\n\n【上游各路方案】\n{{previousOutput}}`;
    const prompt = this.renderTemplate(node.promptTemplate || defaultTpl, {
      run,
      repoContext: '',
      gitSummary: '',
      providerName: actor.shortName,
      previousOutput,
    });
    this.appendNodeLog(run, node.id, `正在汇总 ${(node.dependsOn || []).length} 路输入并生成综合结论...`);
    state.output = await this.runActorOnce(run, node, actor, prompt, node.title, useMock, signal);
  }

  private async executeDebateNode(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
    providers: ProviderConfig[],
    useMock: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    const state = run.nodes[node.id];
    const maxRounds = Math.max(1, Math.min(4, node.maxRounds ?? 2));
    const proActor = this.resolveActor(providers, node.providerId);
    const conActor = this.resolveActor(providers, node.fixProviderId || '');
    const previousOutput = this.getUpstreamOutput(run, node);
    state.maxRounds = maxRounds;

    const transcript: string[] = [];
    for (let r = 1; r <= maxRounds; r++) {
      state.round = r;
      this.appendNodeLog(run, node.id, `=== 辩论第 ${r}/${maxRounds} 轮：${proActor.shortName} vs ${conActor.shortName} ===`);
      const historySoFar = transcript.join('\n\n') || previousOutput || '（首轮开场）';

      const proPrompt = `你是辩论正方/方案主推者（${proActor.shortName}），当前第 ${r}/${maxRounds} 轮。请围绕目标给出清晰主张，并回应上一轮反方质疑。\n\n【议题】\n${run.requirement}\n\n【已有上下文】\n${historySoFar}`;
      const proReply = await this.runActorOnce(
        run,
        node,
        proActor,
        proPrompt,
        `${node.title} · 第${r}轮正方`,
        useMock,
        signal,
      );
      transcript.push(`### 第 ${r} 轮 · 正方（${proActor.shortName}）\n\n${proReply}`);

      const conPrompt = `你是辩论反方/批判审查者（${conActor.shortName}），当前第 ${r}/${maxRounds} 轮。请专门挑刺、指出风险与盲点，或提出更简洁替代路径。\n\n【议题】\n${run.requirement}\n\n【正方刚刚发言】\n${proReply}`;
      const conReply = await this.runActorOnce(
        run,
        node,
        conActor,
        conPrompt,
        `${node.title} · 第${r}轮反方`,
        useMock,
        signal,
      );
      transcript.push(`### 第 ${r} 轮 · 反方（${conActor.shortName}）\n\n${conReply}`);
    }

    state.output = transcript.join('\n\n---\n\n');
  }

  private async executeConditionNode(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
  ): Promise<void> {
    const state = run.nodes[node.id];
    const mode = node.conditionMode || 'contains';
    const pattern = (node.conditionPattern || 'PASS').trim();
    const upstream = this.getUpstreamOutput(run, node) || run.requirement || '';

    let matched = false;
    if (mode === 'regex') {
      try {
        matched = new RegExp(pattern, 'i').test(upstream);
      } catch {
        matched = false;
      }
    } else if (mode === 'not_contains') {
      matched = !upstream.toLowerCase().includes(pattern.toLowerCase());
    } else {
      matched = upstream.toLowerCase().includes(pattern.toLowerCase());
    }

    state.branchResult = matched ? 'true' : 'false';
    const modeLabel = mode === 'regex' ? '正则匹配' : mode === 'not_contains' ? '不包含' : '包含';
    this.appendNodeLog(
      run,
      node.id,
      `条件判断（${modeLabel}「${pattern}」）=> ${matched ? '满足 (TRUE)' : '不满足 (FALSE)'}`,
    );
    state.output = `**条件判断结果**：${matched ? '✅ 满足（走 TRUE 分支）' : '🟠 不满足（走 FALSE 分支）'}\n\n- 规则：\`${modeLabel}\` \`${pattern}\`\n- 已评估上游文本长度：${upstream.length} 字`;
  }

  private async executeFileReadNode(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
  ): Promise<void> {
    const state = run.nodes[node.id];
    const rootDir = path.resolve(run.repoPath || process.cwd());
    const rawList = (node.filePaths || '')
      .split(/[\r\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (rawList.length === 0) {
      state.output = '（未配置文件路径，请在节点属性中填写工作区相对路径）';
      return;
    }

    const sections: string[] = [];
    for (const rel of rawList.slice(0, 12)) {
      const abs = path.isAbsolute(rel) ? path.resolve(rel) : path.resolve(rootDir, rel);
      const checkRel = path.relative(rootDir, abs);
      if (checkRel.startsWith('..') || path.isAbsolute(checkRel)) {
        sections.push(`### ${rel}\n> 跳过：路径超出当前工作区目录`);
        continue;
      }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        sections.push(`### ${rel}\n> 文件不存在`);
        continue;
      }
      const text = fs.readFileSync(abs, 'utf8').slice(0, 24000);
      const ext = path.extname(abs).replace(/^\./, '');
      this.appendNodeLog(run, node.id, `已读取 ${checkRel.replace(/\\/g, '/')} (${text.length} 字)`);
      sections.push(`### ${checkRel.replace(/\\/g, '/')}\n\`\`\`${ext}\n${text}\n\`\`\``);
    }

    state.output = sections.join('\n\n');
  }

  private async executeFileWriteNode(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
    useMock = false,
  ): Promise<void> {
    const state = run.nodes[node.id];
    const rootDir = path.resolve(run.repoPath || process.cwd());
    const relTarget = (node.targetFilePath || '').trim() || `workflow-output-${node.id}.md`;
    assertSafePathSegments(relTarget, '写入路径');
    const abs = path.isAbsolute(relTarget) ? path.resolve(relTarget) : path.resolve(rootDir, relTarget);
    const checkRel = path.relative(rootDir, abs);
    if (checkRel.startsWith('..') || path.isAbsolute(checkRel)) {
      throw new Error(`写入路径超出当前工作区范围：${relTarget}`);
    }

    const previousOutput = this.getUpstreamOutput(run, node);
    const body = this.renderTemplate(node.promptTemplate?.trim() || '{{previousOutput}}', {
      run,
      repoContext: '',
      gitSummary: '',
      previousOutput,
    });

    const cleanRel = checkRel.replace(/\\/g, '/');
    if (useMock) {
      // a dry run shows what would be written and touches nothing
      this.appendNodeLog(run, node.id, `[演练] 本应写入：${abs}（${body.length} 字），未实际写入`);
      state.output = `【演练】这一步本应把上游产物写入 \`${cleanRel}\`（${body.length} 字），演练模式下没有写入任何文件。`;
      return;
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body, 'utf8');
    this.appendNodeLog(run, node.id, `已写入文件：${abs} (${body.length} 字)`);
    state.output = `已成功将上游产物写入工作区文件：\n\n- **相对路径**：\`${cleanRel}\`\n- **完整路径**：\`${abs}\`\n- **写入长度**：${body.length} 字`;
  }

  private async executeHttpNode(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
    useMock: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    const state = run.nodes[node.id];
    const method = node.httpMethod || 'POST';
    const url = (node.httpUrl || '').trim();
    if (!url) {
      state.output = '（未配置请求 URL，已跳过）';
      return;
    }

    const previousOutput = this.getUpstreamOutput(run, node);
    const renderedBody = node.httpBody?.trim()
      ? this.renderTemplate(node.httpBody, { run, repoContext: '', gitSummary: '', previousOutput })
      : JSON.stringify({ requirement: run.requirement, output: previousOutput.slice(0, 4000) });

    this.setNodeCommand(run, node.id, `${method} ${url}`);
    if (useMock) {
      this.appendNodeLog(run, node.id, `[模拟模式] 跳过外部请求 ${method} ${url}`);
      state.output = `**模拟 HTTP 请求成功**\n\n- 请求：\`${method} ${url}\`\n- 负载预览：\`${renderedBody.slice(0, 300)}\``;
      return;
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (node.httpHeaders?.trim()) {
      try {
        Object.assign(headers, JSON.parse(node.httpHeaders));
      } catch {
        for (const line of node.httpHeaders.split(/\r?\n/)) {
          const idx = line.indexOf(':');
          if (idx > 0) {
            headers[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
          }
        }
      }
    }

    this.appendNodeLog(run, node.id, `发送 ${method} ${url}...`);
    const resp = await fetch(url, {
      method,
      headers,
      body: method === 'GET' ? undefined : renderedBody,
      signal,
    });
    const text = await resp.text();
    this.appendNodeLog(run, node.id, `响应状态：HTTP ${resp.status} (${text.length} bytes)`);
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${text.slice(0, 300)}`);
    }
    state.output = `**HTTP ${resp.status} OK** (\`${method} ${url}\`)\n\n\`\`\`\n${text.slice(0, 6000)}\n\`\`\``;
  }

  private async executeDelayNode(
    run: WorkflowRun,
    node: WorkflowNodeConfig,
    useMock: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    const state = run.nodes[node.id];
    const sec = Math.max(1, Math.min(300, Number(node.delaySeconds ?? 5) || 5));
    const actualMs = useMock ? Math.min(1200, sec * 200) : sec * 1000;
    this.appendNodeLog(run, node.id, `等待 ${sec} 秒${useMock ? '（模拟加速）' : ''}...`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, actualMs);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new Error('延时等待已取消'));
        },
        { once: true },
      );
    });
    state.output = `已完成延时等待（${sec} 秒），继续执行下游节点。`;
  }
}

export const engine = new WorkflowEngine();

/**
 * What a member gets when another member @-mentions it: the user's request for this turn first (so the
 * goal survives a long relay), then the member's words that handed over to it.
 */
export function relayHandoffPrompt(userRequest: string, fromName: string, fromContent: string): string {
  const goal = userRequest.trim();
  const shownGoal = goal.length > 2000 ? `${goal.slice(0, 2000)}\n…（后面省略，完整内容见群聊记录）` : goal;
  return [
    ...(shownGoal ? ['【这一轮用户的原始要求】', shownGoal, ''] : []),
    `【群成员 ${fromName} 刚刚 @你，把下面的事交给你】`,
    fromContent,
    '',
    '先看清用户的原始要求，再接着 ' + fromName + ' 的进度往下做；不要从头重来，也不要只回应它最后一句话。',
  ].join('\n');
}
