import type {
  AssistantState,
  BriefingItem,
  ApprovalPayload,
  ChatAttachment,
  ChatSendPayload,
  ModelCatalog,
  ConnectedAgent,
  CreateRunPayload,
  MemberQuotaConfig,
  MemberUsageRecord,
  PreflightReport,
  ProviderConfig,
  ProviderHealth,
  WorkbenchConfig,
  WorkbenchPlugin,
  WorkbenchSnapshot,
  WorkflowDefinition,
  WorkflowPresetTemplate,
  WorkflowRun,
} from '../shared/types';

class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly data: unknown) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new RequestError((data as { error?: string } | null)?.error || `请求失败 (${res.status})`, res.status, data);
  }
  return data as T;
}

export class WorkbenchConflictError extends Error {
  constructor(readonly latest: WorkbenchSnapshot, message = '工作台配置已更新，请根据最新状态重试。') {
    super(message);
  }
}

function rebaseAdditions<T extends { id: string }>(
  base: T[],
  edited: T[],
  latest: T[],
  sameName?: (left: T, right: T) => boolean,
): T[] | null {
  if (base === edited) return latest;
  const addedCount = edited.length - base.length;
  if (addedCount < 0 || !base.every((item, index) => {
    const editedItem = edited[addedCount + index];
    return item === editedItem || JSON.stringify(item) === JSON.stringify(editedItem);
  })) return null;

  const added = edited.slice(0, addedCount);
  if (added.some((item) => latest.some((other) => item.id === other.id || sameName?.(item, other)))) return null;
  return [...added, ...latest];
}

function rebaseWorkbenchAdditions(base: WorkbenchConfig, edited: WorkbenchConfig, latest: WorkbenchConfig): WorkbenchConfig | null {
  const skills = rebaseAdditions(base.skills, edited.skills, latest.skills);
  const plugins = rebaseAdditions(base.plugins, edited.plugins, latest.plugins,
    (left, right) => left.name === right.name && left.kind.startsWith('mcp_') === right.kind.startsWith('mcp_'));
  const knowledge = rebaseAdditions(base.knowledge, edited.knowledge, latest.knowledge);
  const templates = rebaseAdditions(base.templates, edited.templates, latest.templates);
  const schedules = rebaseAdditions(base.schedules, edited.schedules, latest.schedules);
  if (!skills || !plugins || !knowledge || !templates || !schedules) return null;
  return { skills, plugins, knowledge, templates, schedules };
}

async function putWorkbench(workbench: WorkbenchConfig, revision: string): Promise<WorkbenchSnapshot> {
  if (!revision) throw new Error('请重启本地服务以更新工作台保存接口。');
  try {
    return await request<WorkbenchSnapshot>('/api/workbench', {
      method: 'PUT',
      body: JSON.stringify({ workbench, revision }),
    });
  } catch (error) {
    if (error instanceof RequestError && error.status === 409) {
      const latest = error.data as WorkbenchSnapshot | null;
      if (latest?.workbench && typeof latest.revision === 'string') throw new WorkbenchConflictError(latest, error.message);
    }
    throw error;
  }
}

async function saveWorkbench(base: WorkbenchSnapshot, edited: WorkbenchConfig): Promise<WorkbenchSnapshot> {
  let latest: WorkbenchSnapshot;
  if (base.revision) {
    try {
      return await putWorkbench(edited, base.revision);
    } catch (error) {
      if (!(error instanceof WorkbenchConflictError)) throw error;
      latest = error.latest;
    }
  } else {
    latest = await request<WorkbenchSnapshot>('/api/workbench');
  }

  const rebased = rebaseWorkbenchAdditions(base.workbench, edited, latest.workbench);
  if (!rebased) throw new WorkbenchConflictError(latest);
  return putWorkbench(rebased, latest.revision);
}

/** RINNE's state plus the member she currently talks through */
export interface AssistantView {
  state: AssistantState;
  provider: { id: string; name: string } | null;
}

export const api = {
  getHealth: () =>
    request<{ ok: boolean; host: string; port: number; cwd: string }>('/api/health'),

  getAssistant: () => request<AssistantView>('/api/assistant'),
  saveAssistantSettings: (patch: { providerId?: string | null; briefing?: boolean }) =>
    request<AssistantView>('/api/assistant/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  chatAssistant: (content: string, activeRoomId?: string) =>
    request<AssistantView & { openRoomId?: string }>('/api/assistant/chat', {
      method: 'POST',
      body: JSON.stringify({ content, activeRoomId }),
    }),
  decideAssistantAction: (turnId: string, index: number, decision: 'run' | 'cancel', activeRoomId?: string) =>
    request<AssistantView & { openRoomId?: string }>(
      `/api/assistant/turns/${encodeURIComponent(turnId)}/actions/${index}`,
      { method: 'POST', body: JSON.stringify({ decision, activeRoomId }) },
    ),
  markAssistantRead: () => request<AssistantView>('/api/assistant/read', { method: 'POST' }),
  removeAssistantWatch: (id: string) =>
    request<AssistantView>(`/api/assistant/watches/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  removeAssistantSchedule: (id: string) =>
    request<AssistantView>(`/api/assistant/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  stopAssistant: () => request<{ stopped: boolean }>('/api/assistant/stop', { method: 'POST' }),
  clearAssistantChat: () => request<AssistantView>('/api/assistant/turns', { method: 'DELETE' }),
  addAssistantMemory: (text: string) =>
    request<AssistantView>('/api/assistant/memories', { method: 'POST', body: JSON.stringify({ text }) }),
  deleteAssistantMemory: (id: string) =>
    request<AssistantView>(`/api/assistant/memories/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getBriefing: (since: string) =>
    request<{ items: BriefingItem[] }>(`/api/assistant/briefing?since=${encodeURIComponent(since)}`),

  getProviders: () => request<{ providers: ProviderConfig[] }>('/api/providers'),

  getModelCatalog: (source: string, signal?: AbortSignal) =>
    request<ModelCatalog>(`/api/providers/${encodeURIComponent(source)}/models`, { signal }),

  joinModels: (source: string, modelIds: string[]) =>
    request<{ providers: ProviderConfig[]; memberIds: string[] }>(`/api/providers/${encodeURIComponent(source)}/models`, {
      method: 'POST',
      body: JSON.stringify({ modelIds }),
    }),

  saveProviders: (providers: ProviderConfig[]) =>
    request<{ providers: ProviderConfig[] }>('/api/providers', {
      method: 'PUT',
      body: JSON.stringify({ providers }),
    }),

  patchProvider: (id: string, patch: Partial<ProviderConfig>) =>
    request<{ provider: ProviderConfig; providers: ProviderConfig[] }>(
      `/api/providers/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    ),

  checkProviders: () =>
    request<{ health: ProviderHealth[] }>('/api/providers/check', {
      method: 'POST',
    }),

  testProvider: (provider: ProviderConfig) =>
    request<{ ok: boolean; latencyMs: number; message: string }>(
      '/api/providers/test',
      {
        method: 'POST',
        body: JSON.stringify({ provider }),
      },
    ),

  launchProviderTerminal: (command: string, title?: string, autoRun = true) =>
    request<{ ok: boolean; launched: string; autoRun?: boolean }>('/api/providers/launch-terminal', {
      method: 'POST',
      body: JSON.stringify({ command, title, autoRun }),
    }),

  getWorkflow: () => request<{ workflow: WorkflowDefinition }>('/api/workflow'),

  saveWorkflow: (workflow: WorkflowDefinition) =>
    request<{ workflow: WorkflowDefinition; templates?: WorkflowPresetTemplate[] }>('/api/workflow', {
      method: 'PUT',
      body: JSON.stringify({ workflow }),
    }),

  resetWorkflow: () =>
    request<{ workflow: WorkflowDefinition }>('/api/workflow/reset', {
      method: 'POST',
    }),

  generateWorkflow: (
    payload: {
      prompt: string;
      currentWorkflow?: WorkflowDefinition;
      onlineMemberIds?: string[];
      providerId?: string;
      apply?: boolean;
    },
    signal?: AbortSignal,
  ) =>
    request<{
      workflow: WorkflowDefinition;
      generatedBy: string;
      usedLlm: boolean;
      fallbackReason?: string;
    }>('/api/workflow/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),

  listWorkflowTemplates: () =>
    request<{ templates: WorkflowPresetTemplate[] }>('/api/workflow-templates'),

  saveWorkflowTemplate: (payload: {
    id?: string;
    name: string;
    description?: string;
    workflow: WorkflowDefinition;
  }) =>
    request<{ template: WorkflowPresetTemplate; templates: WorkflowPresetTemplate[] }>(
      '/api/workflow-templates',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  applyWorkflowTemplate: (id: string) =>
    request<{ workflow: WorkflowDefinition; template: WorkflowPresetTemplate }>(
      `/api/workflow-templates/${encodeURIComponent(id)}/apply`,
      {
        method: 'POST',
      },
    ),

  deleteWorkflowTemplate: (id: string) =>
    request<{ removed: boolean; templates: WorkflowPresetTemplate[] }>(
      `/api/workflow-templates/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      },
    ),

  listRuns: () => request<{ runs: WorkflowRun[] }>('/api/runs'),
  renameRun: (id: string, title: string) =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}`, { method: 'PATCH', body: JSON.stringify({ title }) }),
  updateRunRepoPath: (id: string, repoPath: string) =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}`, { method: 'PATCH', body: JSON.stringify({ repoPath }) }),

  createRun: (payload: CreateRunPayload) =>
    request<{ run: WorkflowRun }>('/api/runs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  sendChat: (id: string, payload: ChatSendPayload) =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}/chat`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getRun: (id: string) => request<{ run: WorkflowRun }>(`/api/runs/${id}`),

  deleteRun: (id: string) =>
    request<{ removed: boolean }>(`/api/runs/${id}`, { method: 'DELETE' }),

  submitApproval: (id: string, payload: ApprovalPayload) =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  controlWorkflowNode: (id: string, nodeId: string, payload: {
    action: 'stop' | 'steer' | 'resume'; controlId: string; message?: string;
  }) => request<{ run: WorkflowRun }>(`/api/runs/${encodeURIComponent(id)}/nodes/${encodeURIComponent(nodeId)}/control`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Rinne-Control': 'manual' }, body: JSON.stringify(payload),
  }),

  rerunFromNode: (id: string, nodeId: string) =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}/rerun`, {
      method: 'POST',
      body: JSON.stringify({ nodeId }),
    }),

  getNodeWorktreeDiff: (id: string, nodeId: string) =>
    request<{ diff: string }>(`/api/runs/${id}/nodes/${encodeURIComponent(nodeId)}/worktree/diff`),

  resolveNodeWorktree: (id: string, nodeId: string, action: 'merge' | 'discard') =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}/nodes/${encodeURIComponent(nodeId)}/worktree/${action}`, {
      method: 'POST',
    }),

  preflightWorkflow: (payload: { workflow: WorkflowDefinition; repoPath?: string; live?: boolean }, signal?: AbortSignal) =>
    request<{ report: PreflightReport }>('/api/workflow/preflight', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),

  discoverMcp: () =>
    request<{
      sources: Array<{
        source: string;
        file: string;
        servers: import('../shared/mcpImport').McpServerDraft[];
        errors: string[];
      }>;
    }>('/api/workbench/mcp/discover'),

  getCollabDiff: (id: string, revision?: import('../shared/deliveryEvidence').DeliveryRevision) =>
    request<{ diff: string }>(`/api/runs/${id}/collab/diff${revision ? '?' + new URLSearchParams({ ...revision }) : ''}`),

  setWorkflowPreview: (id: string, url: string) =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}/preview`, { method: 'PUT', body: JSON.stringify({ url }) }),

  inlineReview: (id: string, action: 'diff' | 'reject' | 'compare',
    details: import('../shared/deliveryEvidence').DeliveryRevision & {
      digest?: string; comments?: import('../shared/inlineReview').InlineReviewInput[]; batchId?: string;
    }) =>
    request<{ diff?: string; digest?: string; run?: WorkflowRun }>(
      `/api/runs/${id}/inline-review/${action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Rinne-Inline-Review': 'manual' },
        body: JSON.stringify(details),
    }),

  getRevisionPreview: (id: string) =>
    request<{ preview: import('../shared/deliveryEvidence').RevisionPreview | null }>(
      `/api/runs/${id}/delivery-preview`, { cache: 'no-store' }),

  revisionPreview: (id: string, action: 'start' | 'stop' | 'screenshot',
    args: Partial<import('../shared/deliveryEvidence').DeliveryRevision> & { entry?: string; data?: string }) =>
    request<{ preview: import('../shared/deliveryEvidence').RevisionPreview | null }>(
      `/api/runs/${id}/delivery-preview/${action}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Rinne-Preview-Action': 'manual' }, body: JSON.stringify(args) }),

  reviewDelivery: (id: string, action: 'check' | 'approve', revision: import('../shared/deliveryEvidence').DeliveryRevision) =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}/delivery/${action}`, { method: 'POST', body: JSON.stringify(revision) }),

  resolveCollab: (id: string, action: 'apply' | 'discard') =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}/collab/${action}`, { method: 'POST' }),

  getMessageWorktreeDiff: (id: string, msgId: string) =>
    request<{ diff: string }>(`/api/runs/${id}/messages/${encodeURIComponent(msgId)}/worktree/diff`),

  resolveMessageWorktree: (id: string, msgId: string, action: 'merge' | 'discard') =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}/messages/${encodeURIComponent(msgId)}/worktree/${action}`, {
      method: 'POST',
    }),

  abortRun: (id: string) =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}/abort`, {
      method: 'POST',
    }),

  retractMessage: (runId: string, msgId: string) =>
    request<{ run: WorkflowRun }>(
      `/api/runs/${encodeURIComponent(runId)}/messages/${encodeURIComponent(msgId)}/retract`,
      { method: 'POST' },
    ),

  cancelMessage: (runId: string, msgId: string) =>
    request<{ run: WorkflowRun }>(
      `/api/runs/${encodeURIComponent(runId)}/messages/${encodeURIComponent(msgId)}/cancel`,
      { method: 'POST' },
    ),

  uploadFile: (
    id: string,
    payload: {
      name: string;
      mimeType: string;
      dataBase64: string;
      textContent?: string;
    },
  ) =>
    request<{ attachment: ChatAttachment }>(`/api/runs/${id}/upload`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listWorkspaceFiles: (cwd: string, q = '') =>
    request<{
      rootDir: string;
      files: Array<{
        relPath: string;
        absPath: string;
        name: string;
        size: number;
        ext: string;
      }>;
    }>(
      `/api/workspace/files?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(q)}`,
    ),

  getWorkspaceTree: (cwd: string, dir = '', showHidden = false) =>
    request<{
      rootDir: string;
      dir: string;
      entries: Array<{
        name: string;
        relPath: string;
        absPath: string;
        isDir: boolean;
        size: number;
        ext: string;
        mtime: string;
      }>;
    }>(
      `/api/workspace/tree?cwd=${encodeURIComponent(cwd)}&dir=${encodeURIComponent(dir)}&hidden=${showHidden ? '1' : '0'}`,
    ),

  readWorkspaceFile: (cwd: string, file: string) =>
    request<{
      absPath: string;
      relPath: string;
      name: string;
      size: number;
      ext: string;
      isBinary: boolean;
      isImage: boolean;
      truncated?: boolean;
      mimeType: string;
      content: string;
      dataUrl?: string;
    }>(
      `/api/workspace/read?cwd=${encodeURIComponent(cwd)}&file=${encodeURIComponent(file)}`,
    ),

  writeWorkspaceFile: (cwd: string, file: string, content: string) =>
    request<{ ok: boolean; absPath: string; relPath: string; size: number }>(
      '/api/workspace/write',
      {
        method: 'PUT',
        body: JSON.stringify({ cwd, file, content }),
      },
    ),

  createWorkspaceEntry: (cwd: string, relPath: string, kind: 'file' | 'dir') =>
    request<{ ok: boolean; absPath: string; relPath: string; kind: 'file' | 'dir' }>(
      '/api/workspace/create',
      {
        method: 'POST',
        body: JSON.stringify({ cwd, relPath, kind }),
      },
    ),

  getWorkspaceGitStatus: (cwd: string) =>
    request<{
      isGitRepo: boolean;
      branch: string;
      changes: Array<{
        code: string;
        statusLabel: string;
        relPath: string;
        absPath: string;
        gitPath: string;
      }>;
    }>(`/api/workspace/git-status?cwd=${encodeURIComponent(cwd)}`),

  getWorkspaceGitDiff: (cwd: string, file: string) =>
    request<{ file: string; diff: string }>(
      `/api/workspace/git-diff?cwd=${encodeURIComponent(cwd)}&file=${encodeURIComponent(file)}`,
    ),

  openInExplorer: (targetPath: string) =>
    request<{ ok: boolean }>('/api/workspace/open-explorer', {
      method: 'POST',
      body: JSON.stringify({ targetPath }),
    }),

  attachLocalFile: (id: string, absPath: string) =>
    request<{ attachment: ChatAttachment }>(`/api/runs/${id}/attach-local`, {
      method: 'POST',
      body: JSON.stringify({ absPath }),
    }),

  addMaterial: (
    id: string,
    payload: { title: string; content: string; source?: 'manual' | 'file' },
  ) =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}/materials`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteMaterial: (id: string, materialId: string) =>
    request<{ run: WorkflowRun }>(`/api/runs/${id}/materials/${materialId}`, {
      method: 'DELETE',
    }),

  exportRunMarkdown: async (id: string): Promise<string> => {
    const res = await fetch(`/api/runs/${id}/export`);
    if (!res.ok) throw new Error('导出失败');
    return res.text();
  },

  listAgents: () => request<{ agents: ConnectedAgent[] }>('/api/agents'),

  renameAgent: (
    id: string,
    payload: {
      displayName?: string;
      modelName?: string;
      relayName?: string;
      avatar?: string;
      accentColor?: string;
      online?: boolean;
      trigger?: ConnectedAgent['trigger'];
      thinkingLevel?: ConnectedAgent['thinkingLevel'];
    },
  ) =>
    request<{ agent: ConnectedAgent }>(`/api/agents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteAgent: (id: string) =>
    request<{ removed: boolean }>(`/api/agents/${id}`, {
      method: 'DELETE',
    }),

  detectAgentCli: (id: string) =>
    request<{
      ok: boolean;
      found: boolean;
      agent: ConnectedAgent;
      message: string;
      suggestion?: {
        command: string;
        args: string[];
        installCmd: string;
        loginCmd: string;
        note?: string;
      };
    }>(`/api/agents/${id}/detect-cli`, {
      method: 'POST',
    }),

  stopAgentStandby: (id: string) =>
    request<{ ok: boolean; stopped: boolean }>(`/api/agents/${id}/stop-standby`, {
      method: 'POST',
    }),

  createQuickBridgeAgent: (payload: { model: string; avatar?: string; roomId?: string }) =>
    request<{
      ok: boolean;
      agent: ConnectedAgent;
      bridgeDir: string;
      tasksDir: string;
      repliesDir: string;
      watchPyPath: string;
    }>('/api/agents/quick-bridge', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  submitAgentReply: (agentId: string, payload: { taskId?: string; content: string }) =>
    request<{ ok: boolean; matchedTaskId?: string }>(
      `/api/agent/${encodeURIComponent(agentId)}/reply`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  getUsage: () => request<{ usage: Record<string, MemberUsageRecord> }>('/api/usage'),

  updateMemberQuota: (memberId: string, quota: Partial<MemberQuotaConfig>) =>
    request<{ record: MemberUsageRecord; usage: Record<string, MemberUsageRecord> }>(
      `/api/usage/${encodeURIComponent(memberId)}/quota`,
      {
        method: 'PATCH',
        body: JSON.stringify(quota),
      },
    ),

  resetMemberUsage: (memberId: string) =>
    request<{ record: MemberUsageRecord; usage: Record<string, MemberUsageRecord> }>(
      `/api/usage/${encodeURIComponent(memberId)}/reset`,
      {
        method: 'POST',
      },
    ),

  refreshMemberBalance: (memberId: string) =>
    request<{
      ok: boolean;
      supported?: boolean;
      balanceLabel?: string;
      message?: string;
      record?: MemberUsageRecord;
      usage?: Record<string, MemberUsageRecord>;
    }>(`/api/usage/${encodeURIComponent(memberId)}/refresh-balance`, {
      method: 'POST',
    }),

  getWorkbench: () => request<WorkbenchSnapshot>('/api/workbench'),

  saveWorkbench,

  discoverLocalSkills: (cwd?: string, customDir?: string) => {
    const params = new URLSearchParams();
    if (cwd) params.set('cwd', cwd);
    if (customDir) params.set('dir', customDir);
    const qs = params.toString();
    return request<{
      skills: Array<{
        key: string;
        name: string;
        description: string;
        prompt: string;
        trigger?: string;
        source: string;
        filePath: string;
      }>;
      scannedDirs: string[];
    }>(`/api/workbench/skills/discover${qs ? `?${qs}` : ''}`);
  },

  importSkillsFromUrl: (url: string) =>
    request<{
      resolvedUrl: string;
      skills: Array<{
        name: string;
        description: string;
        prompt: string;
        trigger?: string;
      }>;
    }>('/api/workbench/skills/import-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),

  testWorkbenchPlugin: (id: string, cwd?: string) =>
    request<WorkbenchSnapshot & {
      result: { ok: boolean; latencyMs: number; message: string };
      plugin: WorkbenchPlugin;
    }>(`/api/workbench/plugins/${id}/test`, {
      method: 'POST',
      body: JSON.stringify({ cwd }),
    }),

  runScheduledTask: (id: string, roomId?: string) =>
    request<WorkbenchSnapshot & { ok: boolean; message: string }>(
      `/api/workbench/schedules/${id}/run`,
      {
        method: 'POST',
        body: JSON.stringify({ roomId }),
      },
    ),
};

/** Resilient EventSource wrapper that auto-recovers after local server restarts or tab sleep. */
function subscribeEventStream(
  url: string,
  onMessage: (data: string) => void,
  onReconnect?: () => void,
): () => void {
  let closed = false;
  let es: EventSource | null = null;
  let retryTimer: number | null = null;
  let retryMs = 1200;
  let openedOnce = false;

  const clearRetry = () => {
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const connect = () => {
    if (closed) return;
    clearRetry();
    if (es) {
      es.close();
      es = null;
    }
    const current = new EventSource(url);
    es = current;
    current.onopen = () => {
      if (closed || es !== current) return;
      retryMs = 1200;
      if (openedOnce) onReconnect?.();
      openedOnce = true;
    };
    current.onmessage = (ev) => {
      if (closed || es !== current) return;
      onMessage(ev.data);
    };
    current.onerror = () => {
      if (closed || es !== current) return;
      // Close explicitly and manage bounded retry so restarts never leave EventSource permanently CLOSED
      current.close();
      es = null;
      clearRetry();
      const wait = retryMs;
      retryMs = Math.min(4000, Math.round(retryMs * 1.4));
      retryTimer = window.setTimeout(connect, wait);
    };
  };

  const onVisibleOrFocus = () => {
    if (closed) return;
    if (document.visibilityState === 'hidden') return;
    if (!es || es.readyState === EventSource.CLOSED) {
      retryMs = 1200;
      connect();
    } else {
      onReconnect?.();
    }
  };

  connect();
  window.addEventListener('focus', onVisibleOrFocus);
  document.addEventListener('visibilitychange', onVisibleOrFocus);

  return () => {
    closed = true;
    clearRetry();
    window.removeEventListener('focus', onVisibleOrFocus);
    document.removeEventListener('visibilitychange', onVisibleOrFocus);
    es?.close();
    es = null;
  };
}

/** RINNE's live channel: her state when a watched room changes or a daily task runs, and notices. */
export function subscribeAssistant(onEvent: (e: { view?: AssistantView; notice?: string }) => void): () => void {
  return subscribeEventStream('/api/assistant/stream', (raw) => {
    try {
      onEvent(JSON.parse(raw));
    } catch {
      // ignore malformed
    }
  });
}

export function subscribeAgents(
  onUpdate: (agents: ConnectedAgent[]) => void,
): () => void {
  const pullFresh = () => {
    void api.listAgents().then((res) => {
      if (Array.isArray(res.agents)) onUpdate(res.agents);
    }).catch(() => {});
  };
  const unsub = subscribeEventStream(
    '/api/agents/stream',
    (raw) => {
      try {
        const parsed = JSON.parse(raw) as { agents?: ConnectedAgent[] };
        if (Array.isArray(parsed.agents)) {
          onUpdate(parsed.agents);
        }
      } catch {
        // ignore
      }
    },
    pullFresh,
  );
  // Belt-and-suspenders local refresh while tab is visible (0 overhead on loopback)
  const safetyTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible') pullFresh();
  }, 8000);
  return () => {
    window.clearInterval(safetyTimer);
    unsub();
  };
}

export function subscribeRun(
  runId: string,
  onUpdate: (run: WorkflowRun) => void,
): () => void {
  return subscribeEventStream(`/api/runs/${runId}/stream`, (raw) => {
    try {
      const parsed = JSON.parse(raw) as WorkflowRun;
      onUpdate(parsed);
    } catch {
      // ignore malformed heartbeat
    }
  });
}
