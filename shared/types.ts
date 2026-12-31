import type { WorkflowNodeActivity } from './workflowActivity.js';

export type LaneId = 'human' | 'claude' | 'gemini' | 'codex' | 'release';

export type NodeKind =
  | 'human_input'
  | 'human_gate'
  | 'llm'
  | 'shell'
  | 'review_loop'
  | 'condition'
  | 'consensus'
  | 'debate'
  | 'file_read'
  | 'file_write'
  | 'http'
  | 'delay';

export type NodeStatus =
  | 'idle'
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'skipped';

export type ExecutionMode = 'mock' | 'real';

export type ThinkingLevel =
  | 'default'
  | 'off'
  | 'on'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

export type ProviderConnectionType =
  | 'cli'
  | 'openai_api'
  | 'azure_openai'
  | 'anthropic_api'
  | 'gemini_api';

export type CodeBuddyLimits={efforts:ThinkingLevel[];maxInputTokens?:number;contextOptions:number[];defaultContext?:number};
export type CodeBuddyContext='auto'|'max'|number;

export interface ProviderConfig {
  id: string;
  name: string;
  shortName: string;
  displayNameOverride?: string;
  catalogLabel?: string;
  catalogSourceId?: string;
  relayName?: string;
  avatar?: string;
  offline?: boolean;
  thinkingLevel?: ThinkingLevel;
  codeBuddyContext?: CodeBuddyContext;
  accentColor: string;
  connectionType?: ProviderConnectionType;
  subscriptionHint: string;
  command: string;
  args: string[];
  inputMode: 'stdin' | 'arg';
  modelFlag?: string;
  model?: string;
  apiBaseUrl?: string;
  apiKey?: string;
  systemPrompt?: string;
  installCmd: string;
  loginCmd: string;
  docsHint: string;
  timeoutSec: number;
  forceMock?: boolean;
  /**
   * Claude CLI only: let the model start subagents (its built-in Agent tool). Off by default, because
   * subagents spend the same subscription quota; when on, their progress is streamed into the run log.
   */
  allowSubagents?: boolean;
  /**
   * Codex CLI only: let it use the computer / browser control that the Codex desktop app installed
   * (computer-use, browser, chrome plugins). Off by default: those tools act without asking.
   */
  allowComputerUse?: boolean;
}

export interface ProviderHealth {
  id: string;
  command: string;
  installed: boolean;
  lookupFailed?: boolean;
  resolvedPath?: string;
  version?: string;
  checkedAt: string;
}

export interface ModelCatalogEntry {
  model: string;
  displayName: string;
  description: string;
  isDefault: boolean;
}

export type CodexCliModel = ModelCatalogEntry;

export interface ModelPickerSource {
  id: string;
  label: string;
}

export interface ModelCatalog {
  models: Array<ModelCatalogEntry & { joined: boolean }>;
  allowManual: boolean;
  notice?: string;
}

export interface WorkflowNodeConfig {
  id: string;
  title: string;
  subtitle?: string;
  lane: LaneId;
  kind: NodeKind;
  providerId: string;
  enabled?: boolean;
  dependsOn: string[];
  promptTemplate?: string;
  shellCommand?: string;
  maxRounds?: number;
  fixProviderId?: string;
  fixPromptTemplate?: string;
  /** Condition node settings */
  conditionMode?: 'contains' | 'not_contains' | 'regex';
  conditionPattern?: string;
  /** File read / write node settings */
  filePaths?: string;
  targetFilePath?: string;
  /** HTTP / Webhook node settings */
  httpMethod?: 'GET' | 'POST' | 'PUT';
  httpUrl?: string;
  httpHeaders?: string;
  httpBody?: string;
  /** Delay node settings */
  delaySeconds?: number;
  /** Model node may edit code: it runs in its own git worktree + branch, merged only when the user says so */
  codeEdits?: boolean;
  /** Model node: automatic retries on transient failures (timeouts, network, crashes). Default 1, max 3 */
  retries?: number;
  /** Model node: member to switch to when the primary is out of quota / rate-limited / cannot run */
  fallbackProviderId?: string;
  /** How upstream outputs reach this node's prompt: auto (default) / full / summary / none */
  inputMode?: 'auto' | 'full' | 'summary' | 'none';
  /** Model for this node, overriding the member's default (e.g. opus / sonnet / haiku for Claude) */
  model?: string;
  /** Thinking effort for this node, overriding the member's default */
  effort?: ThinkingLevel;
  /** Cheaper model of the same subscription to try before switching to the fallback member */
  downgradeModel?: string;
  position: { x: number; y: number };
  width?: number;
}

export interface WorkflowEdgeConfig {
  id: string;
  source: string;
  target: string;
  label?: string;
  sourceHandle?: string;
  targetHandle?: string;
  dashed?: boolean;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  nodes: WorkflowNodeConfig[];
  edges: WorkflowEdgeConfig[];
  /** Optional cap on model nodes running at once; unset / 0 = no limit (default). Over the cap they wait as "queued" */
  maxParallelModels?: number;
}

export type WorkflowTemplateCategory = 'dev' | 'review' | 'brainstorm' | 'writing' | 'custom';

export interface WorkflowPresetTemplate {
  id: string;
  name: string;
  description: string;
  category?: WorkflowTemplateCategory;
  builtin?: boolean;
  workflow: WorkflowDefinition;
  updatedAt: string;
}

export interface NodeExecutionState {
  nodeId: string;
  status: NodeStatus;
  activity?: WorkflowNodeActivity;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  output: string;
  logs: string[];
  error?: string;
  commandPreview?: string;
  providerUsed?: string;
  usedMock?: boolean;
  round?: number;
  maxRounds?: number;
  decision?: 'approved' | 'rejected';
  humanFeedback?: string;
  branchResult?: 'true' | 'false';
  /** Isolated git worktree this node edited code in (nodes with codeEdits) */
  worktree?: NodeWorktree;
  /** model actually used, when the node or a downgrade picked one */
  modelUsed?: string;
}

export interface NodeWorktree {
  repoTop: string;
  path: string;
  /** where the agent ran (the run's sub-folder inside the worktree) */
  cwd: string;
  branch: string;
  baseCommit: string;
  /**
   * ready: on its own branch, waiting · collab: joined the run's collaboration branch · reverted: taken back out
   * of it · collab_conflict: clashed with the collaboration branch, kept on its own branch
   */
  status: 'ready' | 'empty' | 'merged' | 'discarded' | 'conflict' | 'collab' | 'reverted' | 'collab_conflict';
  /** the commit holding this piece's changes (after finalize) */
  headCommit?: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
  files: string[];
  error?: string;
}

export type ChatRunEventType =
  | 'chat_sent'
  | 'chat_started'
  | 'chat_dispatched'
  | 'chat_claimed'
  | 'chat_completed'
  | 'chat_failed'
  | 'chat_canceled'
  /** the user stopped the running replies to change direction */
  | 'chat_interrupted'
  /** an edit-mode member waits for the one editing before it */
  | 'chat_edit_queued'
  /** an edit-mode member got its own worktree and starts editing */
  | 'chat_edit_started'
  /** the user took back one of their messages */
  | 'chat_retracted'
  /** a retracted reply's file changes left the collaboration branch */
  | 'chat_reverted'
  /** a retracted reply's file changes could not be taken back out */
  | 'chat_revert_failed';

export interface RunEvent {
  id: string;
  timestamp: string;
  type:
    | 'run_started'
    | 'run_completed'
    | 'run_failed'
    | 'run_aborted'
    | 'node_started'
    | 'node_log'
    | 'node_waiting'
    | 'node_completed'
    | 'node_failed'
    | 'node_skipped'
    | 'approval_submitted'
    | ChatRunEventType;
  nodeId?: string;
  turnId?: string;
  memberId?: string;
  messageId?: string;
  taskId?: string;
  durationMs?: number;
  message: string;
}

export interface ChatAttachment {
  workspaceFile?:string;
  id: string;
  name: string;
  size: number;
  mimeType: string;
  savedPath?: string;
  url?: string;
  textContent?: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens?: number;
  costUsd?: number;
  creditsUsed?: number;
  /** model that produced this usage, when known (per-node model overrides) */
  model?: string;
  estimated?: boolean;
  source?: 'api' | 'cli' | 'agent' | 'estimated';
}

export type QuotaTrackMode = 'subscription' | 'credits' | 'calls' | 'tokens';

export interface MemberQuotaConfig {
  mode?: QuotaTrackMode;
  /** Subscription official usage window (e.g. Claude Pro 5h / Gemini / AWS Quick) */
  usedPercent?: number;
  secondaryLabel?: string;
  secondaryUsedPercent?: number;
  resetAtLabel?: string;
  /** Official credits / points (e.g. WorkBuddy 积分 / Cursor Credits) */
  creditUnit?: string;
  creditTotal?: number;
  creditRemaining?: number;
  creditPerCall?: number;
  /** Token / call budgets */
  tokenLimit?: number;
  callLimit?: number;
  periodLabel?: string;
  balanceLabel?: string;
  /** Where the balance figures came from: official API lookup, the agent itself, or typed in by hand */
  balanceSource?: 'api' | 'agent' | 'manual';
  balanceCheckedAt?: string;
  updatedAt?: string;
}

export interface MemberUsageRecord {
  memberId: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  exactTokens: number;
  estimatedTokens: number;
  totalCostUsd?: number;
  /** the same member's usage split by model (one subscription, several models) */
  byModel?: Record<string, { calls: number; totalTokens: number; costUsd?: number }>;
  lastUsedAt?: string;
  quota?: MemberQuotaConfig;
}

export interface ChatMessage {
  memberSource?: import('./memberSource.js').MemberSource;
  publicRecipientIds?: string[];
  relayEnd?: 'off' | 'limit' | 'quiet' | 'failed';
  id: string;
  role: 'user' | 'assistant' | 'system';
  senderId: string;
  senderName: string;
  avatar?: string;
  accentColor: string;
  stageId?: string;
  stageTitle?: string;
  waitingMember?: string;
  content: string;
  attachments?: ChatAttachment[];
  logs: string[];
  /** what the member has written so far, while it is still working (cleared when the reply is done) */
  liveText?: string;
  /** the member's tool steps: files read and changed, commands run (kept after the reply for review) */
  steps?: LiveStep[];
  commandPreview?: string;
  wakePrompt?: string;
  bridgeTaskId?: string;
  bridgeDirectPrompt?: string;
  usage?: TokenUsage;
  status: 'streaming' | 'done' | 'error';
  durationMs?: number;
  createdAt: string;
  /** Edit mode, subscription CLI member: the reply's own git worktree + branch, merged only when the user says so */
  worktree?: NodeWorktree;
  /** Files in the room's workspace that changed while this member worked (members that write directly) */
  workspaceChanges?: string[];
  /** Another directly-writing member was working at the same time, so workspaceChanges may include theirs */
  workspaceChangesShared?: boolean;
  /** Assistant replies: the user message that started this turn (relays included) */
  replyTo?: string;
  /** Taken back by the user: left out of later prompts */
  retracted?: boolean;
}

export interface TaskMaterial {
  id: string;
  title: string;
  content: string;
  source: 'manual' | 'file';
  createdAt: string;
}

export interface WorkflowRun {
  id: string;
  title: string;
  requirement: string;
  repoPath: string;
  branchName: string;
  executionMode: ExecutionMode;
  autoMergeEnabled: boolean;
  autoDeployEnabled: boolean;
  checkCommand: string;
  deployCommand: string;
  status: 'idle' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'aborted';
  createdAt: string;
  updatedAt: string;
  nodes: Record<string, NodeExecutionState>;
  /** Workflow used by this run. Older saved runs may not have a snapshot. */
  workflow?: WorkflowDefinition;
  /** Shared branch where every member's file changes in this room / run add up (see server/collab.ts) */
  collab?: CollabBranch;
  messages: ChatMessage[];
  materials?: TaskMaterial[];
  events: RunEvent[];
}

export interface CreateRunPayload {
  title?: string;
  requirement?: string;
  repoPath: string;
  branchName?: string;
  executionMode: ExecutionMode;
  startWorkflow?: boolean;
  autoMergeEnabled?: boolean;
  autoDeployEnabled?: boolean;
  checkCommand?: string;
  deployCommand?: string;
}

export interface DesktopStatus {
  desktopNumber?: number;
  catalog?: Partial<Record<'chat'|'work',{models:string[];at:number}>>;
  mode?: 'work'|'chat';
  currentModel?: string;
  models?: string[];
  desktop: 'current' | 'other' | 'unknown';
  editor: 'work' | 'chat' | 'draft' | 'none' | 'minimized' | 'foreground' | 'closed';
  error?: string;
}

export interface ChatSendPayload {
  desktopModel?: string;
  desktopOtherOnly?: boolean;
  desktopMode?: 'work'|'chat'|'group';
  content: string;
  attachments?: ChatAttachment[];
  targetProviderIds?: string[];
  mode?: 'chat' | 'workflow';
  workflowTemplateId?: string;
  /** Run this snapshot, for example when it has already passed preflight. */
  workflow?: WorkflowDefinition;
  executionMode?: ExecutionMode;
  repoPath?: string;
  /** Max AI-to-AI @mention auto-relay rounds: 0 = off, >0 = N rounds, -1 = unlimited */
  autoRelayMaxRounds?: number;
  publicFollowUp?: boolean;
  conversationMode?: 'auto' | 'ordered' | 'free';
  /**
   * Edit mode: members may change files. Subscription CLIs work in their own git worktree per reply;
   * external agents write the workspace directly. Off = members are asked not to change files.
   */
  editMode?: boolean;
  /** Stop the replies still running in this room first, then send (changing direction) */
  interrupt?: boolean;
}

export type AgentTrigger =
  | { type: 'manual' }
  | { type: 'cli'; command: string; args?: string[]; inputMode?: 'stdin' | 'arg' }
  | { type: 'webhook'; url: string };

export interface RelayProfile {
  id:string;
  model:string;
  mode:'work'|'chat'|'web'|'thinking';
}
export interface ConnectedAgent {
  relayProfiles?:RelayProfile[];
  relayParent?:string;
  relayProfile?:RelayProfile;
  id: string;
  name: string;
  modelName?: string;
  relayName?: string;
  avatar?: string;
  thinkingLevel?: ThinkingLevel;
  thinkingOptions?: ThinkingLevel[];
  trigger?: AgentTrigger;
  role?: string;
  accentColor: string;
  online: boolean;
  busy: boolean;
  listening?: boolean;
  lastListenAt?: string;
  /** Standby bookkeeping: each empty return costs the agent one model turn to call wait again */
  standbySince?: string;
  idleWakeups?: number;
  lastTaskAt?: string;
  /** set when standby was ended automatically after a long stretch without tasks */
  standbyAutoStoppedAt?: string;
  standbyStoppedAt?: string;
  lastStandbyEnd?: { at: string; reason: 'task' | 'timeout' | 'disconnected' | 'stopped' | 'idle_limit' };
  lastBridgeAt?: string;
  roomId?: string;
  joinedAt: string;
  lastSeenAt: string;
  activeTaskId?: string;
}

export interface AgentTask {
  webFiles?:ChatAttachment[];
  relayProfile?: RelayProfile;
  taskId: string;
  agentId: string;
  roomId: string;
  kind: 'chat' | 'workflow';
  stageId?: string;
  stageTitle?: string;
  thinkingLevel?: ThinkingLevel;
  repoPath: string;
  prompt: string;
  recentHistory?: string;
  progressFilePath?: string;
  createdAt: string;
}

export interface ApprovalPayload {
  decision: 'approved' | 'rejected';
  /** Which waiting gate this decision is for; defaults to the first one waiting */
  nodeId?: string;
  feedback?: string;
  overrideSynthesis?: string;
}

export interface WorkbenchSkill {
  id: string;
  name: string;
  trigger?: string;
  description: string;
  prompt: string;
  autoInject: boolean;
  enabled: boolean;
  /** Optional member IDs (provider IDs or connected agent IDs). Empty/omitted = all members. */
  targetMemberIds?: string[];
  category?: string;
  updatedAt: string;
}

export type PluginKind = 'mcp_stdio' | 'mcp_http' | 'cli_tool' | 'webhook';

export interface WorkbenchPlugin {
  id: string;
  name: string;
  kind: PluginKind;
  description: string;
  enabled: boolean;
  command?: string;
  args?: string[];
  url?: string;
  /** MCP (local command): environment variables for the server, e.g. an access token */
  env?: Record<string, string>;
  /** MCP (HTTP): request headers, e.g. Authorization */
  headers?: Record<string, string>;
  /** MCP (HTTP): streamable HTTP (default) or the older SSE transport */
  transport?: 'http' | 'sse';
  /** where it came from: a catalog id, or paste / codex / claude / cursor … */
  source?: string;
  lastTestOk?: boolean;
  lastTestMessage?: string;
  lastTestedAt?: string;
  updatedAt: string;
}

export interface KnowledgeDoc {
  id: string;
  title: string;
  content: string;
  tags?: string[];
  pinned: boolean;
  source: 'manual' | 'file';
  updatedAt: string;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  mode: 'chat' | 'workflow';
  prompt: string;
  targetIds?: string[];
  updatedAt: string;
}

export interface ScheduledTask {
  id: string;
  name: string;
  enabled: boolean;
  intervalMinutes: number;
  mode: 'chat' | 'workflow';
  prompt: string;
  targetIds?: string[];
  roomId?: string;
  lastRunAt?: string;
  lastStatus?: 'ok' | 'error';
  lastSummary?: string;
  nextRunAt?: string;
  updatedAt: string;
}

export interface WorkbenchConfig {
  skills: WorkbenchSkill[];
  plugins: WorkbenchPlugin[];
  knowledge: KnowledgeDoc[];
  templates: WorkflowTemplate[];
  schedules: ScheduledTask[];
}

export interface WorkbenchSnapshot {
  workbench: WorkbenchConfig;
  revision: string;
}

/** Pre-run check of a workflow: can every step reach its member? */
export type PreflightLevel = 'ok' | 'warn' | 'error';

export type PreflightMemberIssue =
  | 'agent_offline'
  | 'agent_not_standby'
  | 'agent_reconnecting'
  | 'agent_bridge'
  | 'missing_member'
  | 'api_config'
  | 'cli_missing'
  | 'provider_offline'
  | 'quota'
  | 'live_failed';

export type PreflightWorkflowIssueCode = 'missing_repo' | 'missing_input' | 'cycle';

export interface PreflightMember {
  /** member id, plus `@model` when a node asks for a specific model */
  key: string;
  memberId: string;
  model?: string;
  name: string;
  kind: 'cli' | 'api' | 'agent' | 'missing';
  level: PreflightLevel;
  /** structured issue code for 1-click UI quick fixes */
  issue?: PreflightMemberIssue;
  /** one line: what was found */
  summary: string;
  /** real call result (only when a live test was asked for) */
  live?: { ok: boolean; ms: number; message: string };
}

export interface PreflightNode {
  nodeId: string;
  title: string;
  level: PreflightLevel;
  problems: string[];
  /** member keys this step relies on (main, second member, fallback) */
  memberKeys: string[];
  /** a model step with no fallback member while its member is not fully OK */
  suggestFallback?: boolean;
}

export interface PreflightReport {
  checkedAt: string;
  live: boolean;
  level: PreflightLevel;
  workflowProblems: Array<{ level: PreflightLevel; text: string; code?: PreflightWorkflowIssueCode }>;
  nodes: PreflightNode[];
  members: PreflightMember[];
}

/**
 * A room's / run's collaboration branch: every member's file changes add up here, so the next member
 * starts from everyone's work so far. The user's workspace changes only when they apply it.
 */
export interface CollabBranch {
  repoTop: string;
  branch: string;
  /** the user's HEAD when it started */
  head: string;
  /** latest snapshot of the user's workspace (HEAD + uncommitted changes) folded into the branch */
  workspaceCommit: string;
  tip: string;
  /** read-only checkout of the tip: what members without their own worktree read */
  viewPath: string;
  viewCwd: string;
  status: 'active' | 'applied' | 'discarded';
  /** members' changes on top of the workspace */
  filesChanged: number;
  insertions: number;
  deletions: number;
  files: string[];
  pieces: number;
  /** files the last "apply to workspace" could not merge cleanly */
  conflicts?: string[];
  updatedAt: string;
}

// ===== RINNE, the resident assistant (the mascot you can talk to) =====

export interface AssistantMemory {
  id: string;
  text: string;
  createdAt: string;
}

export interface AssistantTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  at: string;
  status: 'done' | 'thinking' | 'error';
  /** memories this reply added or removed, shown under it */
  remembered?: string[];
  forgotten?: string[];
  /** things she offered to do (or did) with this reply */
  actions?: AssistantAction[];
  /** a reply nobody typed for: a watched room changed, or a scheduled task ran */
  kind?: 'notice' | 'scheduled';
}

export type AssistantActionType = 'send' | 'open' | 'watch' | 'unwatch' | 'schedule' | 'unschedule' | 'stop';

/** Something RINNE can do. send / stop / schedule wait for the user's OK; the rest run at once. */
export interface AssistantAction {
  type: AssistantActionType;
  /** a room id, or 'new' (send only) */
  roomId?: string;
  /** title of a new room */
  title?: string;
  members?: string[];
  content?: string;
  editMode?: boolean;
  /** AI-to-AI relay rounds for a send */
  relay?: number;
  watchFor?: AssistantWatch['watchFor'];
  /** daily time, HH:MM */
  time?: string;
  task?: string;
  scheduleId?: string;
  status: 'proposed' | 'done' | 'cancelled' | 'failed';
  /** what it will do, in words */
  summary: string;
  result?: string;
  /** room to show the user once it ran */
  openRoomId?: string;
}

export interface AssistantWatch {
  id: string;
  roomId: string;
  roomTitle: string;
  watchFor: 'error' | 'done' | 'approval' | 'any';
  /** only what happens after this counts */
  since: string;
  /** an approval already reported (so it is not reported again until it clears) */
  approvalSeen?: boolean;
  createdAt: string;
}

export interface AssistantSchedule {
  id: string;
  /** every day at this local time, HH:MM */
  time: string;
  task: string;
  /** local date (YYYY-MM-DD) it last ran */
  lastRunDate?: string;
  createdAt: string;
}

export interface AssistantState {
  /** member whose model RINNE talks with; empty = pick a sensible default */
  providerId?: string;
  /** greet the user with what happened while they were away (computed locally, no model call) */
  briefing: boolean;
  memories: AssistantMemory[];
  turns: AssistantTurn[];
  watches: AssistantWatch[];
  schedules: AssistantSchedule[];
  /** notices and scheduled replies the user has not opened her window to see */
  unread: number;
}

export interface BriefingItem {
  roomId: string;
  roomTitle: string;
  level: 'info' | 'warn' | 'action';
  text: string;
}

/** One thing a member did while working, parsed from its CLI's event stream. */
export interface LiveStep {
  id: string;
  kind: 'read' | 'edit' | 'command' | 'search' | 'web' | 'mcp' | 'agent' | 'plan' | 'think' | 'other';
  /** e.g. "读取 src/App.tsx", "运行 npm test" */
  title: string;
  /** command output, the change made, the plan items… (trimmed) */
  detail?: string;
  status: 'running' | 'done' | 'error';
  at: string;
}
