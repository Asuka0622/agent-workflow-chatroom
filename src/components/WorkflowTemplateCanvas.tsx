import { PromptEditor } from './PromptEditor';
import { NodeAdvancedSettings } from './NodeAdvancedSettings';
import { changeText, readText, acknowledge, type Drafts, type TextDraft } from '../inspectorDrafts';
import { CanvasMiniMap } from './CanvasMiniMap';
import { directLinks } from '../canvasLinks';
import { computeAutoLayout, bypassLanes } from '../canvasLayout';
import { alignment, type Guide } from '../canvasAlignment';
import { routeState, nextSteps } from '../workflowRoutes';
import { MODEL_NODE_KINDS, ThinkingOrb, routeAppearance, runEdgeTypes } from './RunMotion';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  SelectionMode,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useStore,
  useNodesInitialized,
  type Connection,
  type Edge,
  type EdgeMouseHandler,
  type Node,
  type NodeProps,
  type OnConnect,
  type OnDelete,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Undo2,
  Redo2,
  AlertCircle,
  ArrowDown,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock,
  Copy,
  Download,
  FileDown,
  FileInput,
  FileText,
  GitBranch,
  GitFork,
  Globe,
  Hand,
  HelpCircle,
  Layers,
  Unlink,
  LayoutGrid,
  ListOrdered,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  MoreHorizontal,
  MessageSquare,
  Paperclip,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Scale,
  Scan,
  LocateFixed, Search,
  SkipForward,
  Sparkles,
  Square,
  SquareDashed,
  Stethoscope,
  Terminal,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import type {
  ChatAttachment,
  NodeWorktree,
  NodeExecutionState,
  PreflightLevel,
  PreflightReport,
  NodeKind,
  ProviderConfig,
  WorkflowDefinition,
  WorkflowEdgeConfig,
  WorkflowNodeConfig,
  WorkflowPresetTemplate,
  WorkflowRun,
} from '../../shared/types';
import { MarkdownView } from './MarkdownView';
import { api } from '../api';
import { useI18n } from '../i18n';
import { addParallelCollaboration, hasParallelCollaborators, parallelCollaborationGroups } from '../../shared/parallelCollaboration';
import { deleteWorkflowNodeClean, groupWorkflowStages, insertParallelBranchClean } from '../../shared/workflowGraphOps';
import { runForWorkflowCanvas } from '../workflowRunView';
import { WorkflowImportModal } from './WorkflowImportModal';
import { PreflightPanel } from './PreflightPanel';
import { WorkflowNodeLive } from './WorkflowNodeLive';

type CanvasTab = 'steps' | 'canvas' | 'artifacts';

interface CanvasNodeData extends Record<string, unknown> {
  config: WorkflowNodeConfig;
  state?: NodeExecutionState;
  isNext?: boolean;
  nowTick?: number;
  flowHint?: { label: string; tone: 'parallel' | 'merge' | 'chain' };
  providers: ProviderConfig[];
  selected: boolean;
  onQuickModelChange: (nodeId: string, providerId: string) => void;
  openMenu: (id: string, trigger: HTMLElement, point?: { x: number; y: number }) => void;
  menuOpen: boolean;
  onQuickAddChild: (parentId: string) => void;
  onOpenArtifact: (nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
  /** result of the last pre-run check for this step */
  preflight?: { level: PreflightLevel; text: string };
}

function inspectorExcerpt(output: string) {
  const lines = output.trim().slice(0, 2000).split(/\r?\n/);
  const text: string[] = [];
  for (const line of lines) {
    const value = line.trim();
    if (!value || /^~~~|^\x60{3}/.test(value)) continue;
    if (value.startsWith('|') && value.endsWith('|')) {
      if (/^[\s|:-]+$/.test(value)) continue;
      const cells = value.slice(1, -1).split('|').map(cell => cell.trim());
      text.push(cells.join(' · '));
    } else {
      text.push(value.replace(/^#{1,6}\s+/, ''));
    }
  }
  return text.join('\n').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').slice(0, 500);
}

const NODE_WIDTH = 252;
const H_GAP = 58;
const V_GAP = 196;


function needsPixelLayout(nodes: WorkflowNodeConfig[]): boolean {
  if (nodes.length <= 1) return false;
  const maxCoord = Math.max(
    ...nodes.map((n) => Math.max(Math.abs(n.position?.x ?? 0), Math.abs(n.position?.y ?? 0))),
  );
  return maxCoord < 24;
}

function wouldCreateCycle(
  nodes: WorkflowNodeConfig[],
  source: string,
  target: string,
): boolean {
  if (source === target) return true;
  const visited = new Set<string>();
  const stack = [source];
  const depMap = new Map(nodes.map((n) => [n.id, n.dependsOn || []]));
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === target) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const parent of depMap.get(cur) || []) {
      stack.push(parent);
    }
  }
  return false;
}

function buildEdgesFromNodes(
  nodes: WorkflowNodeConfig[],
  prevEdges: WorkflowEdgeConfig[] = [],
): WorkflowEdgeConfig[] {
  const validIds = new Set(nodes.map((n) => n.id));
  const prevMap = new Map<string, WorkflowEdgeConfig>();
  for (const e of prevEdges) {
    prevMap.set(`${e.source}__${e.target}`, e);
  }

  const edges: WorkflowEdgeConfig[] = [];
  let i = 1;
  for (const n of nodes) {
    for (const dep of n.dependsOn || []) {
      if (validIds.has(dep) && dep !== n.id) {
        const existing = prevMap.get(`${dep}__${n.id}`);
        edges.push({
          id: existing?.id || `e_${dep}__${n.id}_${i++}`,
          source: dep,
          target: n.id,
          sourceHandle: existing?.sourceHandle,
          targetHandle: existing?.targetHandle,
          label: existing?.label,
        });
      }
    }
  }
  return edges;
}

const KIND_META: Record<NodeKind, { label: string; labelEn: string; color: string }> = {
  human_input: { label: '输入', labelEn: 'Input', color: '#0284c7' },
  llm: { label: 'AI 节点', labelEn: 'AI Node', color: '#8b5cf6' },
  consensus: { label: '汇总投票', labelEn: 'Consensus', color: '#6366f1' },
  debate: { label: '双模型辩论', labelEn: 'Debate', color: '#ec4899' },
  review_loop: { label: '审查循环', labelEn: 'Review Loop', color: '#059669' },
  condition: { label: '条件分支', labelEn: 'Condition', color: '#f59e0b' },
  human_gate: { label: '人工拍板', labelEn: 'Approval', color: '#d97706' },
  delay: { label: '延时等待', labelEn: 'Delay', color: '#64748b' },
  file_read: { label: '读取文件', labelEn: 'Read File', color: '#0ea5e9' },
  file_write: { label: '写入文件', labelEn: 'Write File', color: '#10b981' },
  shell: { label: 'Shell 命令', labelEn: 'Shell Cmd', color: '#475569' },
  http: { label: 'HTTP 请求', labelEn: 'HTTP', color: '#2563eb' },
};

function renderKindIcon(kind: NodeKind, size = 12) {
  switch (kind) {
    case 'human_input':
      return <User size={size} />;
    case 'human_gate':
      return <Hand size={size} />;
    case 'review_loop':
      return <RefreshCw size={size} />;
    case 'consensus':
      return <Scale size={size} />;
    case 'debate':
      return <MessageSquare size={size} />;
    case 'condition':
      return <GitFork size={size} />;
    case 'delay':
      return <Clock size={size} />;
    case 'file_read':
      return <FileInput size={size} />;
    case 'file_write':
      return <FileDown size={size} />;
    case 'http':
      return <Globe size={size} />;
    case 'shell':
      return <Terminal size={size} />;
    default:
      return <Sparkles size={size} />;
  }
}

interface PaletteItem {
  kind: NodeKind;
  mode: 'child' | 'parallel';
  label: string;
  labelEn: string;
  desc: string;
  descEn: string;
}

const NODE_PALETTE_GROUPS: Array<{ title: string; titleEn: string; items: PaletteItem[] }> = [
  {
    title: 'AI 协作节点',
    titleEn: 'AI Collaboration',
    items: [
      { kind: 'llm', mode: 'child', label: 'AI 模型节点', labelEn: 'AI Model Node', desc: '单模型完成分析、编码或文案', descEn: 'Single model for analysis, coding, or writing' },
      { kind: 'llm', mode: 'parallel', label: '并行分支节点', labelEn: 'Parallel Branch', desc: '与当前节点同时跑多视角', descEn: 'Run alongside current node for blind multi-perspective' },
      { kind: 'consensus', mode: 'child', label: '汇总与投票', labelEn: 'Merge & Judge', desc: '对比多路产出并输出唯一结论', descEn: 'Compare upstream outputs and synthesize one decision' },
      { kind: 'debate', mode: 'child', label: '双模型辩论', labelEn: 'Dual-Model Debate', desc: '正反两模型互评质询 N 轮', descEn: 'Two models critique each other for N rounds' },
      { kind: 'review_loop', mode: 'child', label: '审查修复循环', labelEn: 'Review & Fix Loop', desc: '审查找问题 → 自动修复循环', descEn: 'Review finds issues -> fixer patches until pass' },
    ],
  },
  {
    title: '流程控制',
    titleEn: 'Flow Control',
    items: [
      { kind: 'condition', mode: 'child', label: '条件分支 IF/ELSE', labelEn: 'Condition IF/ELSE', desc: '按关键词/正则分流走不同路径', descEn: 'Route by keyword or regex match' },
      { kind: 'human_gate', mode: 'child', label: '人工拍板关', labelEn: 'Human Approval Gate', desc: '暂停等待人工通过或打回重议', descEn: 'Pause for manual approve or reject' },
      { kind: 'delay', mode: 'child', label: '延时等待', labelEn: 'Delay Timer', desc: '暂停指定秒数后再继续下游', descEn: 'Wait N seconds before continuing' },
    ],
  },
  {
    title: '工具与文件读写',
    titleEn: 'Tools & File I/O',
    items: [
      { kind: 'file_read', mode: 'child', label: '读取工作区文件', labelEn: 'Read Workspace Files', desc: '读取本地代码/文档喂给下游', descEn: 'Load local files as upstream context' },
      { kind: 'file_write', mode: 'child', label: '写入本地文件', labelEn: 'Write Local File', desc: '将上游产出自动落盘保存', descEn: 'Save upstream output to disk' },
      { kind: 'shell', mode: 'child', label: 'Shell 命令', labelEn: 'Shell Command', desc: '执行测试、构建或 Git 脚本', descEn: 'Run tests, builds, or Git commands' },
      { kind: 'http', mode: 'child', label: 'HTTP / Webhook', labelEn: 'HTTP / Webhook', desc: '调接口或推送飞书/企微通知', descEn: 'Call APIs or send webhook alerts' },
    ],
  },
];



const CANVAS_SNAP = 16;

const isClaudeMember = (p: ProviderConfig) =>
  (!p.connectionType || p.connectionType === 'cli') && /(^|[\\/])claude(\.(exe|cmd))?$/i.test(p.command.trim());

/** Model names worth suggesting for a member. Claude CLI accepts the stable aliases; others: their default. */
function modelSuggestionsFor(p?: ProviderConfig): string[] {
  if (!p) return [];
  const own = p.model ? [p.model] : [];
  return isClaudeMember(p) ? Array.from(new Set(['opus', 'sonnet', 'haiku', ...own])) : own;
}

/** Rough difficulty of a node from its title / subtitle. */
function tierForNode(n: WorkflowNodeConfig): 'opus' | 'sonnet' | 'haiku' {
  const text = `${n.title} ${n.subtitle || ''}`;
  if (/规划|方案|架构|设计|审查|评审|审阅|裁判|汇总|合成|决策|plan|design|review|architect|judge/i.test(text)) return 'opus';
  if (/检查|格式|整理|摘要|翻译|命名|校对|lint|format|summar|translate|check/i.test(text)) return 'haiku';
  return 'sonnet';
}

/** Same node data? Callbacks and config compare by identity, run state by value (SSE sends fresh objects). */
function canvasDataEqual(a: CanvasNodeData, b: CanvasNodeData): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof CanvasNodeData>;
  for (const k of keys) {
    if (a[k] === b[k]) continue;
    if (k === 'state' || k === 'flowHint') {
      if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
    }
    return false;
  }
  return true;
}

/** A 1-second clock that only ticks while `active`, so only running nodes re-render each second. */
function useNowTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

const ZoomNodeContext = React.createContext<(id: string) => void>(() => {});

const CanvasStepNodeView: React.FC<NodeProps<Node<CanvasNodeData>>> = ({ data }) => {
  const { isEn, tr } = useI18n();
  const {
    config,
    state,
    flowHint,
    providers,
    selected,
    onQuickModelChange,
    openMenu, menuOpen,
    onQuickAddChild,
    onOpenArtifact,
    onSelectNode,
    preflight,
  } = data;

  const disabled = config.enabled === false;
  const status = disabled ? 'skipped' : state?.status || 'idle';
  const zoomNode = React.useContext(ZoomNodeContext);
  const overview = useStore(store => store.transform[2] < 0.56);
  const nowTick = useNowTick(status === 'running');
  const kindMeta = KIND_META[config.kind] || KIND_META.llm;
  const provider = providers.find((p) => p.id === config.providerId);
  const hasOutput = Boolean(state?.output?.trim());
  const isModelNode = MODEL_NODE_KINDS.has(config.kind);
  const isCondition = config.kind === 'condition';
  const runningElapsedSec =
    status === 'running' && state?.startedAt
      ? Math.max(0, Math.floor(((nowTick || Date.now()) - new Date(state.startedAt).getTime()) / 1000))
      : null;
  const statusPill = (() => {
    switch (status) {
      case 'running':
        return {
          icon: isModelNode ? <ThinkingOrb size={19} /> : <Loader2 size={11} className="spin" />,
          text: `${state?.round ? tr(`第${state.round}轮`, `R${state.round}`) : tr('运行中', 'Running')}${runningElapsedSec !== null ? ` ${runningElapsedSec}s` : ''}`,
          cls: 'is-running',
        };
      case 'waiting_approval':
        return { icon: <Hand size={11} />, text: tr('待拍板', 'Approval'), cls: 'is-waiting' };
      case 'queued':
        return { icon: <Clock size={11} />, text: tr('排队中', 'Queued'), cls: 'is-queued' };
      case 'completed':
        return {
          icon: <CheckCircle2 size={11} />,
          text:
            isCondition && state?.branchResult
              ? state.branchResult === 'true'
                ? tr('满足', 'True')
                : tr('不满足', 'False')
              : state?.durationMs !== undefined
                ? `${(state.durationMs / 1000).toFixed(1)}s`
                : tr('完成', 'Done'),
          cls: 'is-done',
        };
      case 'failed':
        return { icon: <AlertCircle size={11} />, text: tr('失败', 'Failed'), cls: 'is-failed' };
      case 'skipped':
        return { icon: <SkipForward size={11} />, text: tr('跳过', 'Skipped'), cls: 'is-skipped' };
      default:
        if (data.isNext) return { icon: <ArrowDown size={12} />, text: tr('下一步', 'Next'), cls: 'is-next' };
        return { icon: <Circle size={10} />, text: tr('待命', 'Idle'), cls: 'is-idle' };
    }
  })();

  const footerMeta = (() => {
    switch (config.kind) {
      case 'human_input':
        return { icon: <User size={11} />, text: tr('任务起点', 'Task Entry') };
      case 'condition': {
        const modeText =
          config.conditionMode === 'regex'
            ? tr('正则', 'Regex')
            : config.conditionMode === 'not_contains'
              ? tr('不含', 'Excludes')
              : tr('包含', 'Contains');
        return {
          icon: <GitFork size={11} />,
          text: `${modeText} "${config.conditionPattern || 'PASS'}"`,
        };
      }
      case 'file_read':
        return {
          icon: <FileInput size={11} />,
          text: config.filePaths?.split(/[\r\n,]+/)[0]?.trim() || tr('配置读取路径', 'Set file path'),
        };
      case 'file_write':
        return {
          icon: <FileDown size={11} />,
          text: config.targetFilePath?.trim() || 'output.md',
        };
      case 'http':
        return {
          icon: <Globe size={11} />,
          text: `${config.httpMethod || 'POST'} ${config.httpUrl ? config.httpUrl.replace(/^https?:\/\//, '').slice(0, 18) : tr('配置 URL', 'Set URL')}`,
        };
      case 'delay':
        return {
          icon: <Clock size={11} />,
          text: tr(`等待 ${config.delaySeconds ?? 5} 秒`, `Wait ${config.delaySeconds ?? 5}s`),
        };
      case 'shell':
        return {
          icon: <Terminal size={11} />,
          text: config.shellCommand?.slice(0, 20) || tr('本地命令', 'Local cmd'),
        };
      default:
        return null;
    }
  })();

  return (
    <div
      className={`cc-node ${overview ? "cc-overview" : ""} status-${status} ${selected ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''} ${isCondition ? 'is-condition' : ''}`}
      onClick={e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey) onSelectNode(config.id); }}
    >
      {config.kind !== 'human_input' && (
        <Handle type="target" position={Position.Top} className="cc-handle cc-handle-top" />
      )}

      {overview && (
        <button type="button" className="cc-route-summary nodrag nopan"
          title={tr('放大查看', 'Zoom to node') + ' · ' + config.title}
          onClick={e => { e.stopPropagation(); zoomNode(config.id); }}>
          <strong>{config.title}</strong>
          <span className={statusPill.cls}>
            {status === 'completed' && !isCondition ? tr('已完成', 'Done') : statusPill.text}
          </span>
        </button>
      )}
      <div className="cc-node-head">
        <span className="cc-kind-badge">
          {renderKindIcon(config.kind, 14)}
          <span>{config.kind === 'human_gate' ? tr('人工节点', 'Human gate') : isEn ? kindMeta.labelEn : kindMeta.label}</span>
        </span>
        <span className={`cc-status-pill ${statusPill.cls}`}>
          {statusPill.icon}
          <span>{statusPill.text}</span>
        </span>
      </div>

      <div className="cc-node-title" title={config.title}>
        {config.title}
      </div>
      {config.subtitle && (
        <div className="cc-node-sub" title={config.subtitle}>
          {config.subtitle}
        </div>
      )}

      {flowHint && (
        <div className={`cc-node-flow-hint tone-${flowHint.tone}`} title={flowHint.label}>
          <ArrowDown size={12} aria-hidden="true" />{flowHint.label}
        </div>
      )}

      {preflight && preflight.level !== 'ok' && (
        <div className={`cc-node-preflight is-${preflight.level}`} title={preflight.text}>
          {preflight.level === 'error' ? tr('检查：会失败', 'Check: will fail') : tr('检查：需注意', 'Check: attention')}
          <span>{preflight.text}</span>
        </div>
      )}

      {state?.worktree && (
        <div
          className={`cc-node-wt is-${state.worktree.status}`}
          title={`${state.worktree.branch}\n${state.worktree.files.slice(0, 12).join('\n')}`}
        >
          <GitBranch size={10} />
          {state.worktree.status === 'merged'
            ? tr('改动已合并', 'Changes merged')
            : state.worktree.status === 'discarded'
              ? tr('改动已丢弃', 'Changes discarded')
              : state.worktree.status === 'conflict'
                ? tr('合并有冲突', 'Merge conflict')
                : state.worktree.status === 'empty'
                  ? tr('未改动文件', 'No file changes')
                  : tr(
                      `${state.worktree.filesChanged} 个文件 +${state.worktree.insertions} −${state.worktree.deletions} · 待合并`,
                      `${state.worktree.filesChanged} files +${state.worktree.insertions} −${state.worktree.deletions} · to merge`,
                    )}
        </div>
      )}

      {state && (status === 'running' || status === 'queued') && (
        <div className="cc-node-live-log">
          <WorkflowNodeLive state={state} />
        </div>
      )}
      {status === 'failed' && state?.error && (
        <div className="cc-node-live-log is-err" title={state.error}>{state.error}</div>
      )}

      <div className="cc-node-foot">
        {isModelNode ? (
          <div className="cc-model-wrap nodrag nopan" onClick={(e) => e.stopPropagation()}>
            <span
              className="cc-model-dot"
              style={{ background: provider?.accentColor || 'var(--text-muted)' }}
            />
            <select
              className={`cc-model-select ${!config.providerId ? 'is-auto' : ''}`}
              value={config.providerId || ''}
              onChange={(e) => onQuickModelChange(config.id, e.target.value)}
              title={tr('为当前画布节点指派模型', 'Assign model to this node')}
            >
              <option value="">{tr('自动选择模型', 'Auto Model')}</option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.shortName}
                </option>
              ))}
            </select>
          </div>
        ) : config.kind === 'human_gate' ? (
          <button type="button" className="cc-node-details nodrag nopan"
            onClick={(e) => { e.stopPropagation(); onSelectNode(config.id); }}>
            {tr('查看节点详情', 'View details')}
          </button>
        ) : (
          <span className="cc-human-chip" title={footerMeta?.text}>
            {footerMeta?.icon}
            <span className="cc-human-chip-text">{footerMeta?.text}</span>
          </span>
        )}

        <div
          className="cc-node-quick-ops nodrag nopan"
          onClick={(e) => e.stopPropagation()}
        >
          {hasOutput && (
            <button
              type="button"
              className="cc-mini-btn accent"
              title={tr('查看本节点产出预览', 'Preview node output')}
              onClick={() => onOpenArtifact(config.id)}
            >
              <FileText size={14} />
            </button>
          )}
          <button type="button" className="cc-mini-btn"
            title={tr('在此节点后追加下游节点', 'Append downstream node')}
            onClick={() => onQuickAddChild(config.id)}>
            <Plus size={15} />
          </button>
          <button type="button" className="cc-mini-btn cc-node-more"
            aria-label={tr('更多节点操作', 'More node actions')} aria-haspopup="menu"
            aria-expanded={menuOpen} title={tr('更多节点操作', 'More node actions')}
            onClick={e => openMenu(config.id, e.currentTarget)}>
            <MoreHorizontal size={16} />
          </button>
        </div>
      </div>

      {isCondition ? (
        <>
          <div className="cc-cond-handle-labels">
            <span className="is-true">{tr('满足', 'True')}</span>
            <span className="is-false">{tr('不满足', 'False')}</span>
          </div>
          <Handle
            type="source"
            position={Position.Bottom}
            id="true"
            className="cc-handle cc-handle-true"
            style={{ left: '28%' }}
          />
          <Handle
            type="source"
            position={Position.Bottom}
            id="false"
            className="cc-handle cc-handle-false"
            style={{ left: '72%' }}
          />
        </>
      ) : (
        <Handle type="source" position={Position.Bottom} className="cc-handle cc-handle-bottom" />
      )}
    </div>
  );
};

/** Review an isolated worktree: change summary, the diff, and merge / discard. */
export const WorktreePanel: React.FC<{
  wt: NodeWorktree;
  loadDiff: () => Promise<{ diff: string }>;
  resolveAction: (action: 'merge' | 'discard') => Promise<unknown>;
  title?: string;
  emptyText?: string;
}> = ({ wt, loadDiff, resolveAction, title, emptyText }) => {
  const { tr } = useI18n();
  const [diff, setDiff] = useState<string | null>(null);
  const [busy, setBusy] = useState<'diff' | 'merge' | 'discard' | null>(null);
  const [error, setError] = useState('');
  const open = wt.status === 'ready' || wt.status === 'conflict' || wt.status === 'collab' || wt.status === 'collab_conflict';
  const onBranch = wt.status === 'collab';

  const toggleDiff = async () => {
    if (diff !== null) {
      setDiff(null);
      return;
    }
    setBusy('diff');
    setError('');
    try {
      setDiff((await loadDiff()).diff || tr('（没有差异）', '(no diff)'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const resolve = async (action: 'merge' | 'discard') => {
    const ask = onBranch
      ? tr('把这条改动从协作分支撤回？后面其他成员的改动会保留。', 'Take these changes back out of the collaboration branch? Later members’ changes stay.')
      : tr('丢弃这些改动？工作区和分支会被删除，无法恢复。', 'Discard these changes? The worktree and branch are deleted for good.');
    if (action === 'discard' && !window.confirm(ask)) {
      return;
    }
    setBusy(action);
    setError('');
    try {
      await resolveAction(action);
      setDiff(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={`cc-wt-panel is-${wt.status}`}>
      <div className="cc-wt-head">
        <GitBranch size={13} />
        <strong>{title || tr('独立工作区', 'Isolated worktree')}</strong>
        <code title={wt.path}>{wt.branch}</code>
      </div>
      <div className="cc-wt-sum">
        {wt.status === 'empty'
          ? emptyText || tr('这个节点没有修改任何文件。', 'This node changed no files.')
          : wt.status === 'collab'
            ? tr(
                `${wt.filesChanged} 个文件 · +${wt.insertions} −${wt.deletions}，已并入本会话的协作分支，后面的成员会在这个基础上继续。会话上方的「应用到工作区」会把所有成员的改动一次写进工作区。`,
                `${wt.filesChanged} files · +${wt.insertions} −${wt.deletions}, on this room’s collaboration branch; later members build on it. "Apply to workspace" above writes everyone’s changes at once.`,
              )
          : wt.status === 'reverted'
            ? tr('已从协作分支撤回。', 'Taken back out of the collaboration branch.')
          : wt.status === 'merged'
            ? tr(`已写进工作区（${wt.filesChanged} 个文件）。`, `In your workspace (${wt.filesChanged} files).`)
            : wt.status === 'discarded'
              ? tr('改动已丢弃。', 'Changes discarded.')
              : tr(
                  `${wt.filesChanged} 个文件 · +${wt.insertions} −${wt.deletions}，还没进入你的仓库。`,
                  `${wt.filesChanged} files · +${wt.insertions} −${wt.deletions}, not in your repo yet.`,
                )}
      </div>
      {wt.status === 'collab_conflict' && (
        <div className="cc-wt-err">
          {wt.error || tr('和协作分支冲突。', 'Clashed with the collaboration branch.')}
          <br />
          {tr('可以在终端里手动合并：', 'Merge it by hand:')} <code>git merge {wt.branch}</code>
        </div>
      )}
      {wt.status === 'conflict' && (
        <div className="cc-wt-err">
          {tr('合并有冲突，已撤回，你的仓库保持原样。可以在终端里手动合并分支：', 'Merge conflicted and was rolled back; your repo is unchanged. Merge the branch by hand:')}
          <code>git merge {wt.branch}</code>
          {wt.error && <pre>{wt.error}</pre>}
        </div>
      )}
      {open && wt.files.length > 0 && (
        <ul className="cc-wt-files">
          {wt.files.slice(0, 12).map((f) => (
            <li key={f}>{f}</li>
          ))}
          {wt.files.length > 12 && <li>… {tr(`还有 ${wt.files.length - 12} 个`, `${wt.files.length - 12} more`)}</li>}
        </ul>
      )}
      {open && wt.filesChanged > 0 && (
        <div className="cc-wt-actions">
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void toggleDiff()}>
            {busy === 'diff' ? tr('读取中…', 'Loading…') : diff !== null ? tr('收起差异', 'Hide diff') : tr('查看差异', 'View diff')}
          </button>
          {(wt.status === 'ready' || wt.status === 'conflict') && (
            <button type="button" className="btn btn-sm btn-ink" disabled={busy !== null} onClick={() => void resolve('merge')}>
              {busy === 'merge' ? tr('合并中…', 'Merging…') : tr('合并到当前分支', 'Merge into current branch')}
            </button>
          )}
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void resolve('discard')}>
            {busy === 'discard' ? tr('处理中…', 'Working…') : onBranch ? tr('撤回这一条', 'Take back out') : tr('丢弃', 'Discard')}
          </button>
        </div>
      )}
      {error && <div className="cc-wt-err">{error}</div>}
      {diff !== null && (
        <pre className="cc-wt-diff">
          {diff.split('\n').map((line, i) => (
            <span
              key={i}
              className={
                line.startsWith('+++') || line.startsWith('---')
                  ? 'is-file'
                  : line.startsWith('+')
                    ? 'is-add'
                    : line.startsWith('-')
                      ? 'is-del'
                      : line.startsWith('@@')
                        ? 'is-hunk'
                        : line.startsWith('diff ')
                          ? 'is-head'
                          : undefined
              }
            >
              {line}
              {'\n'}
            </span>
          ))}
        </pre>
      )}
    </div>
  );
};

// Re-render a node only when its own data object changes (the canvas reuses unchanged data objects).
const CanvasStepNode = React.memo(CanvasStepNodeView);

function useLinkPreview(scope: string | null, nodes: Node<CanvasNodeData>[], edges: Edge[]) {
  const [hover, setHover] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const clear = useCallback(() => {
    window.clearTimeout(timer.current);
    setHover(null);
  }, []);
  useEffect(() => {
    clear();
    window.addEventListener('blur', clear);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('blur', clear);
    };
  }, [scope, clear]);

  const enter = useCallback((event: React.MouseEvent, node: Node) => {
    if (!scope || event.buttons || !window.matchMedia('(any-hover: hover)').matches) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHover(node.id), 145);
  }, [scope]);

  const view = useMemo(() => {
    if (!scope || !hover || !nodes.some(n => n.id === hover)) return { nodes, edges };
    const links = directLinks(hover, edges);
    if (!links.neighbors.size) return { nodes, edges };
    return {
      nodes: nodes.map(n => {
        const role = n.id === hover ? 'origin' : links.neighbors.has(n.id) ? 'neighbor' : 'quiet';
        return { ...n, className: ((n.className || '') + ' cc-trace-' + role).trim() };
      }),
      edges: edges.map(e => {
        const related = links.edges.has(e.id);
        if (e.selected || (!related && ['live', 'approval', 'failed'].includes(String(e.data?.state)))) return e;
        return { ...e, className: ((e.className || '') + (related ? ' cc-trace-link' : ' cc-trace-quiet')).trim() };
      }),
    };
  }, [scope, hover, nodes, edges]);
  return { ...view, enter, clear };
}

function NodeFinder({ nodes, jump }: { nodes: WorkflowNodeConfig[]; jump: (id: string) => void }) {
  const { tr, isEn } = useI18n();
  const uid = React.useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const open = query !== null;
  const term = query?.trim().toLowerCase() ?? '';
  const matches = open ? nodes.map((node, i) => {
    const meta = KIND_META[node.kind] || KIND_META.llm;
    const kind = node.kind === 'human_gate' ? tr('人工节点', 'Human gate') : isEn ? meta.labelEn : meta.label;
    return { node, number: i + 1, kind };
  }).filter(({node, number, kind}) => !term || String(number) === term || String(number).padStart(2, '0') === term ||
    (node.title + ' ' + kind).toLowerCase().includes(term)) : [];
  const index = Math.min(cursor, matches.length - 1);
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [index, term, open]);
  function finish(id?: string) {
    setQuery(null);
    trigger.current?.focus({ preventScroll: true });
    if (id) jump(id);
  }
  const label = tr('查找节点', 'Find node');
  return <div className="cc-finder" onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget)) setQuery(null);
  }}>
    <button type="button" ref={trigger} className="cc-zoom-btn" title={label + ' (/)'} aria-label={label}
      aria-keyshortcuts="/" aria-expanded={open} onClick={() => { setCursor(0); setQuery(open ? null : ''); }}>
      <Search size={14}/>
    </button>
    {open && <div className="cc-finder-panel">
      <label><Search size={15}/>
        <input autoFocus role="combobox" aria-label={label} aria-expanded="true" aria-controls={uid}
          aria-autocomplete="list" aria-activedescendant={index >= 0 ? uid + '-' + index : undefined}
          placeholder={tr('搜索名称、类型或序号', 'Name, type or number')} value={query}
          onChange={e => { setQuery(e.target.value); setCursor(0); }}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Escape') { e.preventDefault(); finish(); }
            if (!matches.length) return;
            if (e.key === 'Enter') { e.preventDefault(); finish(matches[index].node.id); }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setCursor((index + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
            }
          }}/>
        <small aria-live="polite">{matches.length}/{nodes.length}</small>
      </label>
      <div ref={list} id={uid} role="listbox" aria-label={label} onMouseDown={e => e.preventDefault()}>
        {matches.map(({node, number, kind}, i) =>
          <div key={node.id} id={uid + '-' + i} role="option" aria-selected={i === index}
            onPointerMove={e => { if (e.pointerType === 'mouse') setCursor(i); }}
            onClick={() => finish(node.id)}>
            <small>{String(number).padStart(2, '0')}</small>
            <span title={node.title}>{node.title}</span><small>{kind}</small>
          </div>)}
      </div>
      {!matches.length && <div role="status">{tr('未找到匹配的节点', 'No matching nodes')}</div>}
      <footer>{tr('↑↓ 选择　↵ 定位　Esc 关闭', '↑↓ Select　↵ Go　Esc Close')}</footer>
    </div>}
  </div>;
}

function ZoomPercent() {
  const percent = useStore((state) => Math.round(state.transform[2] * 100));
  return <>{percent}%</>;
}

function cameraDuration() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220;
}

function useCanvasCamera(key: string | null, target?: string) {
  const wrap = useRef<HTMLDivElement>(null);
  const initialized = useNodesInitialized();
  const { getNodes, getNodesBounds, setViewport, getViewport, viewportInitialized } = useReactFlow();
  const mode = useRef<'initial' | 'focus' | 'all' | 'manual'>('initial');
  const current = useRef(target);
  React.useLayoutEffect(() => { current.current = target; }, [target]);

  const frame = useCallback((view: 'focus' | 'all', duration = 0, nodeId?: string) => {
    const el = wrap.current;
    if (!el || !el.clientWidth || !el.clientHeight) return;
    const nodes = getNodes().filter(n => !n.hidden);
    if (!nodes.length) return;
    const hud = el.querySelector<HTMLElement>('.cc-flow-overlays');
    const controls = el.querySelector<HTMLElement>('.cc-zoom-pill');
    const top = hud ? hud.offsetTop + hud.offsetHeight + 14 : 16;
    const bottom = (controls?.offsetTop ?? el.clientHeight) - 14;
    const height = Math.max(80, bottom - top);
    const focus = nodes.find(n => n.id === (nodeId ?? current.current)) ?? nodes[0];
    const box = getNodesBounds(view === 'all' ? nodes : [focus]);
    if (!box.width || !box.height) return;
    const inset = view === 'all' ? 100 : 36;
    const zoom = Math.max(0.08, Math.min(1, (el.clientWidth - inset) / box.width, height / box.height));
    mode.current = nodeId ? 'manual' : view;
    void setViewport({
      x: el.clientWidth / 2 - (box.x + box.width / 2) * zoom,
      y: top + height / 2 - (box.y + box.height / 2) * zoom,
      zoom,
    }, { duration });
  }, [getNodes, getNodesBounds, setViewport]);

  const zoomNode = useCallback((id: string) => frame('focus', cameraDuration(), id), [frame]);

  React.useLayoutEffect(() => { mode.current = 'initial'; }, [key]);
  React.useLayoutEffect(() => {
    const el = wrap.current;
    if (!key || !el || !initialized || !viewportInitialized) return;
    let width = el.clientWidth;
    let height = el.clientHeight;
    const resize = () => {
      if (mode.current === 'manual') {
        const v = getViewport();
        void setViewport({ ...v, x: v.x + (el.clientWidth - width) / 2, y: v.y + (el.clientHeight - height) / 2 });
      } else {
        frame(mode.current === 'initial' ? (current.current ? 'focus' : 'all') : mode.current);
      }
      width = el.clientWidth;
      height = el.clientHeight;
    };
    if (mode.current === 'initial') resize();
    const observer = new ResizeObserver(() => {
      if (width !== el.clientWidth || height !== el.clientHeight) resize();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [key, initialized, viewportInitialized, frame, getViewport, setViewport]);

  return {
    wrap, zoomNode,
    zoomBy: (factor: number | null, selected: string | null) => {
      const el = wrap.current;
      if (!el) return;
      mode.current = 'manual';
      const v = getViewport();
      const zoom = factor === null ? 1 : Math.max(0.08, Math.min(2, v.zoom * factor));
      const node = selected && getNodes().find(n => n.id === selected);
      let x = el.clientWidth / 2;
      let y = el.clientHeight / 2;
      if (node) {
        const box = getNodesBounds([node]);
        const cx = v.x + (box.x + box.width / 2) * v.zoom;
        const cy = v.y + (box.y + box.height / 2) * v.zoom;
        if (cx > 0 && cy > 0 && cx < el.clientWidth && cy < el.clientHeight) {
          x = cx;
          y = cy;
        }
      }
      const ratio = zoom / v.zoom;
      void setViewport({ x: x + (v.x - x) * ratio, y: y + (v.y - y) * ratio, zoom },
        { duration: cameraDuration() ? 150 : 0 });
    },
    manual: () => { mode.current = 'manual'; },
    show: (view: 'focus' | 'all') => frame(view, cameraDuration()),
  };
}

const nodeTypes = {
  canvasStep: CanvasStepNode,
};

export interface WorkflowTemplateCanvasProps {
  appMode?: 'simple' | 'pro';
  onSwitchToProMode?: () => void;
  workflow: WorkflowDefinition;
  workflowTemplates: WorkflowPresetTemplate[];
  providers: ProviderConfig[];
  run: WorkflowRun | null;
  theme: 'light' | 'dark';
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onClose: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onHistory: (action: 'undo' | 'redo') => void;
  onSaveWorkflow: (updated: WorkflowDefinition, toastMsg?: string) => Promise<void>;
  onSaveNode: (updated: WorkflowNodeConfig) => Promise<boolean>;
  onApplyTemplate: (templateId: string) => Promise<void>;
  onSaveAsTemplate: (name: string, description: string, sourceWorkflow?: WorkflowDefinition) => Promise<void>;
  onCreateBlankCanvas?: () => Promise<void>;
  /** save an imported workflow as a new template; `open` puts it on the canvas (backing up an unsaved one) */
  onImportWorkflow?: (workflow: WorkflowDefinition, open: boolean) => Promise<void>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
  onAutoAssignModels?: () => Promise<void>;
  onGenerateWorkflow?: (prompt: string, generatorId?: string) => Promise<void>;
  onCancelGenerateWorkflow?: () => void;
  aiGeneratorOptions?: Array<{ id: string; label: string; group: 'agent' | 'api' }>;
  aiGeneratorId?: string;
  onChangeAiGeneratorId?: (id: string) => void;
  onRunWorkflow: (promptText?: string, dryRun?: boolean) => void;
  preflight: PreflightReport | null;
  showPreflight: boolean;
  preflightBusy: 'quick' | 'live' | null;
  preflightError: string;
  runPending: boolean;
  onPreflight: (live: boolean) => void;
  onClosePreflight: () => void;
  onContinueWorkflow: () => void;
  onSetFallback: (nodeId: string, memberId: string) => void;
  onReplaceNodeMember?: (nodeId: string, memberId: string) => void;
  defaultRepoPath?: string;
  onChangeRepoPath?: (nextPath: string) => void;
  onPickFolder?: () => Promise<void> | void;
  onOpenProviders?: () => void;
  onToast?: (msg: string) => void;
  onAbortWorkflow?: () => void;
  onRerunFromNode: (nodeId: string) => void;
  onOpenApproval: () => void;
  onExportMarkdown: () => Promise<void>;
  onArchiveOutputToKnowledge?: (title: string, content: string) => Promise<void>;
  hasComposerInput: boolean;
  composerInput?: string;
  onChangeComposerInput?: (next: string) => void;
  onFocusComposer?: () => void;
  pendingAttachments?: ChatAttachment[];
  uploadingFiles?: boolean;
  onAttachFiles?: (files: FileList | File[] | null) => Promise<void> | void;
  onRemoveAttachment?: (attachmentId: string) => void;
}

const InnerWorkflowCanvas: React.FC<WorkflowTemplateCanvasProps> = ({
  appMode = 'pro',
  onSwitchToProMode,
  workflow,
  workflowTemplates,
  providers,
  run: roomRun,
  theme,
  isFullscreen,
  onToggleFullscreen,
  onClose,
  canUndo, canRedo, onHistory,
  onSaveWorkflow: onSaveWorkflowProp,
  onSaveNode: onSaveNodeProp,
  onApplyTemplate,
  onSaveAsTemplate,
  onCreateBlankCanvas,
  onImportWorkflow,
  onDeleteTemplate,
  onAutoAssignModels,
  onGenerateWorkflow,
  onCancelGenerateWorkflow,
  aiGeneratorOptions = [],
  aiGeneratorId = 'auto',
  onChangeAiGeneratorId,
  onRunWorkflow,
  preflight,
  showPreflight,
  preflightBusy,
  preflightError,
  runPending,
  onPreflight,
  onClosePreflight,
  onContinueWorkflow,
  onSetFallback,
  onReplaceNodeMember,
  defaultRepoPath,
  onChangeRepoPath,
  onPickFolder,
  onOpenProviders,
  onToast,
  onAbortWorkflow,
  onRerunFromNode,
  onOpenApproval,
  onExportMarkdown,
  onArchiveOutputToKnowledge,
  hasComposerInput,
  composerInput = '',
  onChangeComposerInput,
  onFocusComposer,
  pendingAttachments = [],
  uploadingFiles = false,
  onAttachFiles,
  onRemoveAttachment,
}) => {
  const { isEn, tr } = useI18n();
  const { fitView, getNodes, getZoom, screenToFlowPosition } = useReactFlow();
  const run = runForWorkflowCanvas(roomRun, workflow);
  // The parent hands us fresh save functions on every render; keep stable wrappers so node
  // callbacks (and so the memoised nodes) do not change each time the room updates.
  const saveWorkflowPropRef = useRef(onSaveWorkflowProp);
  saveWorkflowPropRef.current = onSaveWorkflowProp;
  const saveNodePropRef = useRef(onSaveNodeProp);
  saveNodePropRef.current = onSaveNodeProp;
  const onSaveWorkflow = useCallback<WorkflowTemplateCanvasProps['onSaveWorkflow']>(
    (...args) => saveWorkflowPropRef.current(...args),
    [],
  );
  const onSaveNode = useCallback<WorkflowTemplateCanvasProps['onSaveNode']>(
    (...args) => saveNodePropRef.current(...args),
    [],
  );
  const isSimpleMode = appMode === 'simple';
  const [activeTab, setActiveTab] = useState<CanvasTab>(() => {
    try {
      const saved = window.localStorage.getItem('wf_canvas_active_tab_v1');
      if (saved === 'steps' || saved === 'canvas') return saved;
    } catch {
      // ignore storage errors
    }
    return 'canvas';
  });
  const effectiveTab: CanvasTab = isSimpleMode && activeTab === 'canvas' ? 'steps' : activeTab;
  useEffect(() => {
    if (isSimpleMode) return;
    if (activeTab !== 'canvas' && activeTab !== 'steps') return;
    try {
      window.localStorage.setItem('wf_canvas_active_tab_v1', activeTab);
    } catch {
      // ignore storage errors
    }
  }, [activeTab, isSimpleMode]);
  const [showCanvasMgr, setShowCanvasMgr] = useState(false);
  const [pendingDeleteTplId, setPendingDeleteTplId] = useState<string | null>(null);
  const [showHeaderDeleteConfirm, setShowHeaderDeleteConfirm] = useState(false);
  const [deletingTplId, setDeletingTplId] = useState<string | null>(null);
  const canvasMgrRef = useRef<HTMLDivElement | null>(null);
  const canvasPickerBtnRef = useRef<HTMLButtonElement | null>(null);
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [locatedStepId, setLocatedStepId] = useState<string | null>(null);
  const [stepTitleDraft, setStepTitleDraft] = useState('');
  const [stepSubDraft, setStepSubDraft] = useState('');
  const [stepPromptDraft, setStepPromptDraft] = useState('');
  const [boxMode, setBoxMode] = useState(false);
  const [handMode, setHandMode] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [copiedArtifact, setCopiedArtifact] = useState(false);
  const [showNodePalette, setShowNodePalette] = useState(false);
  const [showMoreTools, setShowMoreTools] = useState(false);
  const [isAnimatingLayout, setIsAnimatingLayout] = useState(false);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const paletteRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!handMode && !showNodePalette && !showMoreTools && !showCanvasMgr && !showHeaderDeleteConfirm) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as globalThis.Node | null;
      if (!target) return;
      const inDock = dockRef.current?.contains(target);
      const inPalette = paletteRef.current?.contains(target);
      const inMore = moreRef.current?.contains(target);
      if (!inDock && !inPalette && !inMore) {
        setShowNodePalette(false);
        setShowMoreTools(false);
      }
      if (showCanvasMgr) {
        const inMgr = canvasMgrRef.current?.contains(target);
        const inPicker = canvasPickerBtnRef.current?.contains(target);
        if (!inMgr && !inPicker) {
          setShowCanvasMgr(false);
          setPendingDeleteTplId(null);
        }
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHandMode(false);
        setShowNodePalette(false);
        setShowMoreTools(false);
        setShowCanvasMgr(false);
        setPendingDeleteTplId(null);
        setShowHeaderDeleteConfirm(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [handMode, showNodePalette, showMoreTools, showCanvasMgr, showHeaderDeleteConfirm]);

  // Save-as-template inline popover
  const [showSaveTpl, setShowSaveTpl] = useState(false);
  const [tplNameDraft, setTplNameDraft] = useState('');
  const [tplDescDraft, setTplDescDraft] = useState('');

  // Unified composer input (fullscreen canvas edits the exact same input + attachments as the main composer)
  const [showQuickRunPrompt, setShowQuickRunPrompt] = useState(false);
  const [isRunBarDragOver, setIsRunBarDragOver] = useState(false);
  const runFileInputRef = useRef<HTMLInputElement | null>(null);
  const simpleRunInputRef = useRef<HTMLInputElement | null>(null);
  const trimmedComposerInput = composerInput.trim();
  const canLaunchRun = Boolean(trimmedComposerInput || hasComposerInput || pendingAttachments.length > 0);

  useEffect(() => {
    if (!isFullscreen && showQuickRunPrompt) {
      setShowQuickRunPrompt(false);
    }
  }, [isFullscreen, showQuickRunPrompt]);

  const handleRunBarPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (!onAttachFiles) return;
    const files = Array.from(e.clipboardData?.items || [])
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (files.length > 0) {
      e.preventDefault();
      void onAttachFiles(files);
    }
  };

  const handleRunBarDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!onAttachFiles) return;
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      setIsRunBarDragOver(false);
      void onAttachFiles(files);
    }
  };

  // AI workflow generator bar + JSON import ref + compact usage guide
  const [showAiBar, setShowAiBar] = useState(false);
  const [showUsageGuide, setShowUsageGuide] = useState(false);
  const [aiPromptText, setAiPromptText] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const preflightByNode = useMemo(() => {
    const map = new Map<string, { level: PreflightLevel; text: string }>();
    for (const n of preflight?.nodes || []) map.set(n.nodeId, { level: n.level, text: n.problems.join('\n') });
    return map;
  }, [preflight]);

  // the import window, with text dropped / pasted on the canvas to start from
  const [importDraft, setImportDraft] = useState<{ text: string; fileName: string } | null>(null);

  // Ctrl+V a workflow JSON anywhere outside a text field opens the import window with it
  useEffect(() => {
    if (!onImportWorkflow) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.closest('input, textarea, select, [contenteditable="true"]') || target.isContentEditable)) return;
      const text = e.clipboardData?.getData('text/plain') || '';
      if (!/"nodes"\s*:/.test(text)) return;
      e.preventDefault();
      setImportDraft({ text, fileName: '' });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [onImportWorkflow]);

  // Live 1s elapsed timer while any workflow node is running
  const hasRunningWorkflowNode = useMemo(
    () =>
      run?.status === 'running' ||
      workflow.nodes.some((n) => run?.nodes[n.id]?.status === 'running'),
    [run, workflow.nodes],
  );
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (!hasRunningWorkflowNode) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasRunningWorkflowNode]);

  const [inspectorTab, setInspectorTab] = useState<'overview' | 'output' | 'settings'>('overview');
  const editingNode = inspectorTab === 'settings';
  const inspectorRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selectedNodeId) inspectorRef.current?.focus({ preventScroll: true });
  }, [selectedNodeId]);
  const [drafts, setDrafts] = useState<Drafts>(() => new Map());
  const [saving, setSaving] = useState(() => new Set<string>());
  React.useLayoutEffect(() => {
    setDrafts(new Map());
    setSaving(new Set());
    setInspectorTab('overview');
  }, [workflow.id]);
  useEffect(() => {
    setDrafts(prev => {
      if (!prev.size) return prev;
      const ids = new Set(workflow.nodes.map(n => n.id));
      const stale = [...prev.keys()].filter(id => !ids.has(id));
      if (!stale.length) return prev;
      const next = new Map(prev);
      stale.forEach(id => next.delete(id));
      return next;
    });
  }, [workflow.nodes]);
  const workflowRef = useRef(workflow);
  workflowRef.current = workflow;

  const activeTemplate = useMemo(
    () => workflowTemplates.find((t) => t.id === workflow.id),
    [workflowTemplates, workflow.id],
  );
  const customTemplates = useMemo(
    () => workflowTemplates.filter((t) => !t.builtin),
    [workflowTemplates],
  );
  const builtinTemplates = useMemo(
    () => workflowTemplates.filter((t) => t.builtin),
    [workflowTemplates],
  );

  useEffect(() => {
    setShowHeaderDeleteConfirm(false);
  }, [workflow.id]);

  const handleConfirmDeleteTemplate = async (tplId: string) => {
    if (deletingTplId) return;
    setDeletingTplId(tplId);
    try {
      await onDeleteTemplate(tplId);
    } finally {
      setDeletingTplId(null);
      setPendingDeleteTplId((cur) => (cur === tplId ? null : cur));
      setShowHeaderDeleteConfirm(false);
    }
  };

  const selectedNode = useMemo(
    () => workflow.nodes.find((n) => n.id === selectedNodeId) || null,
    [workflow.nodes, selectedNodeId],
  );

  const patch = selectedNode ? drafts.get(selectedNode.id) : undefined;
  const busy = !!selectedNode && saving.has(selectedNode.id);
  const unsavedText = !!patch;
  React.useLayoutEffect(() => {
    // Resolve the tab only on navigation, not on every keystroke.
    setInspectorTab(prev => selectedNodeId && (patch || prev === 'settings') ? 'settings' : 'overview');
  }, [selectedNodeId]);
  function field(key: keyof TextDraft) {
    const value = patch?.[key] ?? readText(selectedNode, key);
    const update = (input: React.SetStateAction<string>) => {
      if (selectedNode) setDrafts(prev => changeText(prev, selectedNode, key, input));
    };
    return [value, update] as const;
  }
  const [draftTitle, setDraftTitle] = field('title');
  const [draftSubtitle, setDraftSubtitle] = field('subtitle');
  const [draftPrompt, setDraftPrompt] = field('promptTemplate');
  const [draftShellCmd, setDraftShellCmd] = field('shellCommand');
  const [draftCondPattern, setDraftCondPattern] = field('conditionPattern');
  const [draftFilePaths, setDraftFilePaths] = field('filePaths');
  const [draftTargetFile, setDraftTargetFile] = field('targetFilePath');
  const [draftHttpUrl, setDraftHttpUrl] = field('httpUrl');
  const [draftHttpHeaders, setDraftHttpHeaders] = field('httpHeaders');
  const [draftHttpBody, setDraftHttpBody] = field('httpBody');

  const resolvedPositions = useMemo(() => {
    if (needsPixelLayout(workflow.nodes)) {
      return computeAutoLayout(workflow.nodes, workflow.edges);
    }
    const map: Record<string, { x: number; y: number }> = {};
    for (const n of workflow.nodes) {
      map[n.id] = { x: n.position?.x ?? 120, y: n.position?.y ?? 60 };
    }
    return map;
  }, [workflow.nodes, workflow.edges]);

  const handleQuickModelChange = useCallback(
    (nodeId: string, providerId: string) => {
      const target = workflowRef.current.nodes.find((n) => n.id === nodeId);
      if (!target) return;
      void onSaveNode({ ...target, providerId });
    },
    [onSaveNode],
  );

  const handleQuickToggleEnabled = useCallback(
    (nodeId: string) => {
      const target = workflowRef.current.nodes.find((n) => n.id === nodeId);
      if (!target) return;
      void onSaveNode({ ...target, enabled: target.enabled === false });
    },
    [onSaveNode],
  );

  const handleOpenArtifact = useCallback((nodeId: string) => {
    setSelectedArtifactId(nodeId);
    setActiveTab('artifacts');
  }, []);

  const addNodeToCanvas = useCallback(
    async (kind: NodeKind, mode: 'child' | 'parallel', anchorNodeId?: string, split?: WorkflowEdgeConfig) => {
      const wf = workflowRef.current;
      const anchor =
        wf.nodes.find((n) => n.id === anchorNodeId) ||
        wf.nodes.find((n) => n.id === selectedNodeId) ||
        wf.nodes[wf.nodes.length - 1];

      const id = `stage_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const basePositions = needsPixelLayout(wf.nodes)
        ? computeAutoLayout(wf.nodes, wf.edges)
        : Object.fromEntries(wf.nodes.map((n) => [n.id, n.position]));

      const anchorPos = (anchor && basePositions[anchor.id]) || { x: 240, y: 40 };
      const dependsOn =
        mode === 'parallel' && anchor && anchor.dependsOn.length > 0
          ? [...anchor.dependsOn]
          : anchor
            ? [anchor.id]
            : [];

      const newPos =
        mode === 'parallel'
          ? { x: anchorPos.x + NODE_WIDTH + H_GAP, y: anchorPos.y }
          : { x: anchorPos.x, y: anchorPos.y + V_GAP };

      const defaults: Record<NodeKind, Partial<WorkflowNodeConfig>> = {
        human_input: { title: '需求输入', subtitle: '工作流起点', providerId: 'human', lane: 'human' },
        llm: {
          title: mode === 'parallel' ? '并行专家视角' : 'AI 协作节点',
          subtitle: '结合需求与上游产出完成本阶段工作',
          providerId: '',
          lane: 'claude',
          promptTemplate:
            '你是当前阶段负责专家（当前模型：{{providerName}}）。请结合原始需求与上游阶段产出，高质量完成本阶段任务。\n\n【用户需求】\n{{requirement}}\n\n【前序产出】\n{{previousOutput}}',
        },
        consensus: {
          title: '多模型汇总与投票',
          subtitle: '对比上游各路输出，打分并给出唯一采纳结论',
          providerId: '',
          lane: 'claude',
          promptTemplate:
            '你是多模型汇总与投票裁判（当前模型：{{providerName}}）。请对比上游各路模型的输出，按「共识点 / 分歧点 / 评分对比表 / 最终采纳结论」输出综合方案。\n\n【用户需求】\n{{requirement}}\n\n【上游各路方案】\n{{previousOutput}}',
        },
        debate: {
          title: '双模型互评辩论',
          subtitle: '正反双方交替质询多轮，收敛更优解',
          providerId: '',
          fixProviderId: '',
          maxRounds: 2,
          lane: 'gemini',
        },
        review_loop: {
          title: '审查与自动修复循环',
          subtitle: '审查找问题 → 修复模型改 → 循环至通过',
          providerId: '',
          fixProviderId: '',
          maxRounds: 2,
          lane: 'codex',
          promptTemplate:
            '请作为严格审查员检查当前产出，若需修改请在末尾输出 `VERDICT: CHANGES_REQUESTED`，否则输出 `VERDICT: PASS`。\n\n【目标】\n{{requirement}}\n\n【待审内容】\n{{previousOutput}}',
        },
        condition: {
          title: '条件分支判断',
          subtitle: '满足走左侧绿线，不满足走右侧橙线',
          providerId: 'system',
          lane: 'human',
          conditionMode: 'contains',
          conditionPattern: 'PASS',
        },
        human_gate: {
          title: '人工拍板关',
          subtitle: '暂停等待人工确认通过或打回重议',
          providerId: 'human',
          lane: 'human',
        },
        delay: {
          title: '延时等待',
          subtitle: '等待指定时间后再继续推进下游',
          providerId: 'system',
          lane: 'release',
          delaySeconds: 5,
        },
        file_read: {
          title: '读取工作区文件',
          subtitle: '读取本地代码或文档作为下游上下文',
          providerId: 'system',
          lane: 'release',
          filePaths: 'README.md',
        },
        file_write: {
          title: '写入本地文件',
          subtitle: '将上游产物自动保存为工作区文件',
          providerId: 'system',
          lane: 'release',
          targetFilePath: 'docs/workflow-report.md',
          promptTemplate: '{{previousOutput}}',
        },
        shell: {
          title: 'Shell 命令执行',
          subtitle: '在工作区运行测试、构建或脚本命令',
          providerId: 'shell',
          lane: 'release',
          shellCommand: '{{checkCommand}}',
        },
        http: {
          title: 'HTTP / Webhook 请求',
          subtitle: '调用本地接口或发送飞书/企微通知',
          providerId: 'system',
          lane: 'release',
          httpMethod: 'POST',
          httpUrl: '',
          httpBody: '{"title":"{{requirement}}","content":"{{previousOutput}}"}',
        },
      };

      const cfg = defaults[kind] || defaults.llm;
      const newNode: WorkflowNodeConfig = {
        id,
        title: cfg.title || '新节点',
        subtitle: cfg.subtitle || '',
        lane: cfg.lane || 'claude',
        kind,
        providerId: cfg.providerId ?? '',
        fixProviderId: cfg.fixProviderId,
        maxRounds: cfg.maxRounds,
        conditionMode: cfg.conditionMode,
        conditionPattern: cfg.conditionPattern,
        filePaths: cfg.filePaths,
        targetFilePath: cfg.targetFilePath,
        httpMethod: cfg.httpMethod,
        httpUrl: cfg.httpUrl,
        httpBody: cfg.httpBody,
        delaySeconds: cfg.delaySeconds,
        promptTemplate: cfg.promptTemplate,
        shellCommand: cfg.shellCommand,
        enabled: true,
        dependsOn,
        position: newPos,
      };

      const materializedNodes = wf.nodes.map((n) => ({
        ...n,
        position: basePositions[n.id] || n.position,
      }));
      if (split && anchor) {
        const dest = materializedNodes.find(n => n.id === split.target);
        if (!dest?.dependsOn.includes(anchor.id) || anchor.id !== split.source) return;
        // Make room for one row without re-laying out manually positioned branches.
        const row = dest.position.y;
        if (row > anchorPos.y) {
          const insertY = Math.max(anchorPos.y + V_GAP, row - V_GAP);
          newNode.position = { x: dest.position.x, y: insertY };
          const blocked = materializedNodes.some(n => Math.abs(n.position.x - dest.position.x) < NODE_WIDTH &&
            Math.abs(n.position.y - insertY) < V_GAP);
          if (blocked) {
            // Open a slot immediately above the target without overlapping its neighbours.
            newNode.position.y = Math.max(row, anchorPos.y + V_GAP);
            const shift = newNode.position.y + V_GAP - row;
            for (const n of materializedNodes) {
              if (n.position.y >= row) n.position = { ...n.position, y: n.position.y + shift };
            }
          }
        } else {
          newNode.position.x = Math.max(...materializedNodes.map(n => n.position.x + (n.width ?? NODE_WIDTH))) + H_GAP;
        }
        dest.dependsOn = dest.dependsOn.map(dep => dep === anchor.id ? id : dep);
        materializedNodes.splice(materializedNodes.indexOf(dest), 0, newNode);
        const edges = buildEdgesFromNodes(materializedNodes, wf.edges);
        const input = edges.find(e => e.source === anchor.id && e.target === id);
        const output = edges.find(e => e.source === id && e.target === dest.id);
        if (!input || !output) return;
        Object.assign(input, { sourceHandle: split.sourceHandle, label: split.label, dashed: split.dashed });
        output.targetHandle = split.targetHandle;
        focusGroup.current = [anchor.id, id, dest.id];
        await onSaveWorkflow({ ...wf, nodes: materializedNodes, edges },
          tr(`已插入「${newNode.title}」`, `Inserted ${newNode.title}`));
        setSelectedNodeId(id);
        return;
      }
      const nextNodes = [...materializedNodes, newNode];
      const nextEdges = buildEdgesFromNodes(nextNodes, wf.edges);

      // If parent was a condition node, tag newly added child with 'true' by default
      if (anchor?.kind === 'condition' && mode === 'child') {
        const addedEdge = nextEdges.find((e) => e.source === anchor.id && e.target === id);
        if (addedEdge) {
          addedEdge.sourceHandle = 'true';
          addedEdge.label = '满足';
        }
      }

      await onSaveWorkflow(
        { ...wf, nodes: nextNodes, edges: nextEdges },
        `已添加「${newNode.title}」`,
      );
      setSelectedNodeId(id);
      setShowNodePalette(false);
    },
    [onSaveWorkflow, selectedNodeId, tr],
  );

  const handleQuickAddChild = useCallback(
    (parentId: string) => {
      void addNodeToCanvas('llm', 'child', parentId);
    },
    [addNodeToCanvas],
  );

  const handleQuickDeleteNode = useCallback(
    (nodeId: string) => {
      const wf = workflowRef.current;
      const result = deleteWorkflowNodeClean(wf, nodeId);
      if (!result) return;
      const { nextNodes, removed } = result;
      setExpandedStepId((cur) => (cur === nodeId ? null : cur));
      setSelectedNodeId((cur) => (cur === nodeId ? null : cur));
      void onSaveWorkflow(
        { ...wf, nodes: nextNodes, edges: buildEdgesFromNodes(nextNodes, wf.edges) },
        tr(`已删除节点「${removed.title}」`, `Deleted node "${removed.title}"`),
      );
    },
    [onSaveWorkflow, tr],
  );

  const [nodeMenu, setNodeMenu] = useState<{
    id: string; trigger: HTMLElement | SVGElement; x: number; y: number; edgeId?: string;
  } | null>(null);
  const nodeMenuRef = useRef<HTMLDivElement>(null);
  const openMenu = useCallback<CanvasNodeData['openMenu']>((id, trigger, point) => {
    const rect = trigger.getBoundingClientRect();
    setShowNodePalette(false);
    setShowMoreTools(false);
    setNodeMenu(prev => !point && prev?.trigger === trigger ? null : {
      id, trigger, x: point?.x ?? rect.left, y: point?.y ?? rect.bottom,
    });
  }, []);
  const openEdgeMenu: EdgeMouseHandler = (event, edge) => {
    if (handMode || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    setShowNodePalette(false);
    setShowMoreTools(false);
    const trigger = event.currentTarget as SVGElement;
    const rect = trigger.getBoundingClientRect();
    const atPointer = event.clientX || event.clientY;
    setNodeMenu({ id: edge.source, edgeId: edge.id, trigger,
      x: atPointer ? event.clientX : rect.left + rect.width / 2,
      y: atPointer ? event.clientY : rect.top + rect.height / 2 });
  };
  const menuTarget = nodeMenu && workflow.nodes.find(n => n.id === nodeMenu.id);
  const menuEdge = nodeMenu?.edgeId
    ? (workflow.edges.length ? workflow.edges : buildEdgesFromNodes(workflow.nodes)).find(e => e.id === nodeMenu.edgeId)
    : undefined;
  const edgeDest = menuEdge && workflow.nodes.find(n => n.id === menuEdge.target);
  const menuTitle = edgeDest ? `${menuTarget?.title} → ${edgeDest.title}` : menuTarget?.title;
  const switchBranch = (edge: WorkflowEdgeConfig, branch: 'true' | 'false') => {
    setNodeMenu(null);
    const edges = buildEdgesFromNodes(workflow.nodes, workflow.edges).map(e =>
      e.source === edge.source && e.target === edge.target && e.sourceHandle !== branch
        ? { ...e, sourceHandle: branch, label: branch === 'true' ? '满足' : '不满足' } : e);
    void onSaveWorkflow({ ...workflow, edges }, tr('已切换条件分支', 'Branch updated'));
  };
  React.useLayoutEffect(() => {
    if (!nodeMenu) return;
    const menu = nodeMenuRef.current;
    const wrap = menu?.parentElement;
    if (!menu || !wrap || !menuTarget || (nodeMenu.edgeId && !edgeDest)) { setNodeMenu(null); return; }
    const bounds = wrap.getBoundingClientRect();
    const x = nodeMenu.x - bounds.left, y = nodeMenu.y - bounds.top;
    const left = x + menu.offsetWidth + 8 < bounds.width ? x + 4 : x - menu.offsetWidth - 4;
    menu.style.left = Math.max(6, Math.min(bounds.width - menu.offsetWidth - 6, left)) + 'px';
    const top = y + menu.offsetHeight + 8 < bounds.height ? y + 4 : y - menu.offsetHeight - 4;
    menu.style.top = Math.max(6, Math.min(bounds.height - menu.offsetHeight - 6, top)) + 'px';
    (menu.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? menu).focus({ preventScroll: true });
    const outside = (e: Event) => {
      if (e.target instanceof globalThis.Node && (menu.contains(e.target) ||
        (nodeMenu.trigger.tagName === 'BUTTON' && nodeMenu.trigger.contains(e.target)))) return;
      setNodeMenu(null);
    };
    const close = () => setNodeMenu(null);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [nodeMenu, menuTarget?.id, edgeDest?.id, effectiveTab, isFullscreen, workflow.id]);
  const handleSelectNode = useCallback((nid: string) => {
    setSelectedNodeId(nid);
    setShowNodePalette(false);
  }, []);

  const routes = useMemo(() => {
    const edges = workflow.edges.length ? workflow.edges : buildEdgesFromNodes(workflow.nodes);
    const disabled = new Set(workflow.nodes.filter(n => n.enabled === false).map(n => n.id));
    const enabled = edges.filter(e => !disabled.has(e.source) && !disabled.has(e.target));
    const next = nextSteps(run, enabled);
    return { edges, next, disabled };
  }, [workflow.edges, workflow.nodes, run]);

  const computedNodes = useMemo<Node<CanvasNodeData>[]>(() => {
    const enabledList = workflow.nodes.filter((n) => n.enabled !== false);
    const nodeById = new Map(workflow.nodes.map((n) => [n.id, n]));
    const parentSigCounts = new Map<string, number>();
    for (const n of enabledList) {
      if (n.kind === 'human_input') continue;
      const sig = [...(n.dependsOn || [])].sort().join('|');
      if (sig) parentSigCounts.set(sig, (parentSigCounts.get(sig) || 0) + 1);
    }

    return workflow.nodes.map((cfg) => {
      let flowHint: CanvasNodeData['flowHint'];
      if (cfg.kind !== 'human_input' && cfg.enabled !== false) {
        const deps = cfg.dependsOn || [];
        const sig = [...deps].sort().join('|');
        if (deps.length >= 2) {
          flowHint = {
            label: tr(`汇合 ${deps.length} 路结果（可见全部上游）`, `Merges ${deps.length} branches (sees all)`),
            tone: 'merge',
          };
        } else if (sig && (parentSigCounts.get(sig) || 0) >= 2) {
          flowHint = {
            label: tr('本轮独立并行', 'Independent in this round'),
            tone: 'parallel',
          };
        } else if (deps.length === 1) {
          const parent = nodeById.get(deps[0]);
          if (parent && parent.kind !== 'human_input') {
            flowHint = {
              label: tr(`接续「${parent.title}」输出`, `Receives "${parent.title}"`),
              tone: 'chain',
            };
          }
        }
      }

      return {
        id: cfg.id,
        type: 'canvasStep',
        deletable: cfg.kind !== 'human_input',
        position: resolvedPositions[cfg.id] || { x: 240, y: 40 },
        data: {
          config: cfg,
          state: run?.nodes[cfg.id],
          isNext: routes.next.has(cfg.id),
          flowHint,
          providers,
          selected: selectedNodeId === cfg.id,
          onQuickModelChange: handleQuickModelChange,
          openMenu, menuOpen: !nodeMenu?.edgeId && nodeMenu?.id === cfg.id,
          onQuickAddChild: handleQuickAddChild,
          onOpenArtifact: handleOpenArtifact,
          onSelectNode: handleSelectNode,
          preflight: preflightByNode.get(cfg.id),
        },
      };
    });
  }, [
    preflightByNode,
    routes,
    workflow.nodes,
    resolvedPositions,
    run,
    providers,
    selectedNodeId,
    handleSelectNode,
    handleQuickModelChange,
    openMenu, nodeMenu?.id, nodeMenu?.edgeId,
    handleQuickAddChild,
    handleOpenArtifact,
    tr,
  ]);

  const computedEdges = useMemo<Edge[]>(() => {
    return routes.edges.map((e) => {
      const state = routes.disabled.has(e.source) || routes.disabled.has(e.target) ? 'inactive' : routeState(run, e);
      const route = state === 'next' && !routes.next.has(e.target) ? 'idle' : state;
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        label:
          e.label ||
          (e.sourceHandle === 'true'
            ? tr('满足', 'True')
            : e.sourceHandle === 'false'
              ? tr('不满足', 'False')
              : undefined),
        labelStyle: {
          fontSize: 10.5,
          fontWeight: 600,
          fill: theme === 'dark' ? '#cbd5e1' : '#475569',
        },
        labelBgStyle: {
          fill: theme === 'dark' ? '#1a1c21' : '#ffffff',
          fillOpacity: 0.92,
        },
        interactionWidth: 24,
        ...routeAppearance(e, route, theme === 'dark'),
      };
    });
  }, [routes, run, theme, tr]);

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<Node<CanvasNodeData>>(computedNodes);
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState<Edge>(computedEdges);

  const routedEdges = useMemo(() => {
    const lanes = bypassLanes(rfNodes, rfEdges);
    return lanes.size ? rfEdges.map(edge => lanes.has(edge.id)
      ? { ...edge, data: { ...edge.data, laneX: lanes.get(edge.id) } }
      : edge) : rfEdges;
  }, [rfNodes, rfEdges]);

  // Nodes being dragged right now: run updates must not pull them back to their saved spot.
  const draggingIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setRfNodes((prev) => {
      const prevById = new Map(prev.map((n) => [n.id, n]));
      return computedNodes.map((next) => {
        const cur = prevById.get(next.id);
        if (!cur) return next;
        const dragging = draggingIdsRef.current.has(next.id);
        const position = dragging ? cur.position : next.position;
        const data = canvasDataEqual(cur.data, next.data) ? cur.data : next.data;
        if (
          data === cur.data &&
          position.x === cur.position.x &&
          position.y === cur.position.y &&
          cur.type === next.type &&
          cur.deletable === next.deletable &&
          cur.draggable === next.draggable
        ) {
          return cur;
        }
        // keep React Flow's own fields (measured size, selection) and swap in the new data / position
        return { ...cur, type: next.type, draggable: next.draggable, deletable: next.deletable, data, position };
      });
    });
  }, [computedNodes, setRfNodes]);

  useEffect(() => {
    // keep an edge the user has selected (to delete it) selected across run updates
    setRfEdges((prev) => {
      const selected = new Set(prev.filter((e) => e.selected).map((e) => e.id));
      return selected.size === 0
        ? computedEdges
        : computedEdges.map((e) => (selected.has(e.id) ? { ...e, selected: true } : e));
    });
  }, [computedEdges, setRfEdges]);

  const prevWorkflowIdRef = useRef(workflow.id);
  useEffect(() => {
    if (prevWorkflowIdRef.current !== workflow.id) {
      prevWorkflowIdRef.current = workflow.id;
      setSelectedNodeId(null);
    }
  }, [workflow.id]);

  const picked = rfNodes.filter(n => n.selected);
  const editable = picked.filter(n => n.data.config.kind !== 'human_input');
  const batch = boxMode || picked.length > 1;
  const trace = useLinkPreview(
    effectiveTab === 'canvas' && !handMode && !batch && !nodeMenu ? workflow.id : null,
    rfNodes, routedEdges,
  );
  const clearSelection = () => {
    setBoxMode(false);
    setSelectedNodeId(null);
    setRfNodes(nodes => nodes.map(n => n.selected ? { ...n, selected: false } : n));
    setRfEdges(edges => edges.map(e => e.selected ? { ...e, selected: false } : e));
  };
  const toggleBatch = (enabled: boolean) => {
    const ids = new Set(editable.map(n => n.id));
    const nodes = workflow.nodes.map(n => ids.has(n.id) ? { ...n, enabled } : n);
    void onSaveWorkflow({ ...workflow, nodes }, enabled ? tr('已启用所选节点', 'Selection enabled') : tr('已停用所选节点', 'Selection disabled'));
  };
  const pendingCopies = useRef<string[]>([]);
  useEffect(() => {
    const ids = pendingCopies.current;
    if (!ids.length) return;
    pendingCopies.current = [];
    if (!workflow.nodes.some(n => n.id === ids[0])) return;
    setRfNodes(nodes => nodes.map(n => ({ ...n, selected: ids.includes(n.id) })));
    setRfEdges(edges => edges.map(e => e.selected ? { ...e, selected: false } : e));
  }, [workflow, setRfNodes, setRfEdges]);
  const focusGroup = useRef<string[]>([]);
  useEffect(() => {
    const ids = focusGroup.current;
    if (!ids.length) return;
    if (!ids.every(id => workflow.nodes.some(n => n.id === id))) {
      focusGroup.current = [];
      return;
    }
    const group = rfNodes.filter(n => ids.includes(n.id));
    if (group.length !== ids.length || group.some(n => !n.measured?.width || !n.measured.height)) return;
    focusGroup.current = [];
    void fitView({ nodes: group, padding: 0.24, maxZoom: 1, duration: cameraDuration() });
  }, [rfNodes, workflow, fitView]);
  const duplicateNodes = (ids: string[]) => {
    const originals = workflow.nodes.filter(n => ids.includes(n.id) && n.kind !== 'human_input');
    if (!originals.length) return;
    const prefix = 'copy_' + Date.now().toString(36) + '_';
    const copies = new Map(originals.map((n, i) => [n.id, prefix + i]));
    const right = Math.max(...workflow.nodes.map(n => resolvedPositions[n.id].x + (n.width || 248)));
    const left = Math.min(...originals.map(n => resolvedPositions[n.id].x));
    const dx = Math.ceil((right - left + 64) / CANVAS_SNAP) * CANVAS_SNAP;
    const nodes = [
      ...workflow.nodes.map(n => ({ ...n, position: resolvedPositions[n.id] })),
      ...originals.map(n => ({
        ...n, id: copies.get(n.id)!, title: n.title + tr(' 副本', ' Copy'),
        position: { x: resolvedPositions[n.id].x + dx, y: resolvedPositions[n.id].y },
        dependsOn: n.dependsOn.map(id => copies.get(id) ?? id),
      })),
    ];
    const copiedEdges = workflow.edges.filter(e => copies.has(e.target)).map((e, i) => ({
      ...e, id: prefix + 'edge_' + i, source: copies.get(e.source) ?? e.source, target: copies.get(e.target)!,
    }));
    pendingCopies.current = [...copies.values()];
    focusGroup.current = [...copies.keys(), ...copies.values()];
    setSelectedNodeId(null);
    setBoxMode(false);
    void onSaveWorkflow({ ...workflow, nodes, edges: buildEdgesFromNodes(nodes, [...workflow.edges, ...copiedEdges]) },
      tr(`已复制 ${originals.length} 个节点`, `Duplicated ${originals.length} nodes`));
  };
  const selectionKeys = useRef<(event: KeyboardEvent) => boolean>(() => false);
  const paneRef = useRef<HTMLElement>(null);
  const historyHandler = useRef(onHistory);
  historyHandler.current = onHistory;
  useEffect(() => {
    if (effectiveTab !== 'canvas') return;
    let inside = isFullscreen;
    const track = (event: PointerEvent) => {
      inside = !!paneRef.current?.contains(event.target as HTMLElement);
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || (!(event.ctrlKey || event.metaKey) && event.key !== 'Escape' && event.key !== '/')
        || draggingIdsRef.current.size || document.querySelector('.modal-backdrop, [role="dialog"][aria-modal="true"]')) return;
      const el = event.target;
      if (!(el instanceof HTMLElement) || el.isContentEditable || el.closest('input,textarea,select,[role="textbox"]')) return;
      if (el === document.body ? !inside : !paneRef.current?.contains(el)) return;
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.repeat) {
        const finder = paneRef.current?.querySelector<HTMLButtonElement>('.cc-finder button');
        if (finder?.offsetWidth && getComputedStyle(finder).visibility === 'visible') {
          event.preventDefault();
          finder.click();
        }
        return;
      }
      if (selectionKeys.current(event)) { event.preventDefault(); return; }
      const key = event.key.toLowerCase();
      if (key !== 'z' && !(key === 'y' && !event.shiftKey)) return;
      event.preventDefault();
      historyHandler.current(key === 'y' || event.shiftKey ? 'redo' : 'undo');
    };
    document.addEventListener('pointerdown', track, true);
    document.addEventListener('keydown', keyDown);
    return () => {
      document.removeEventListener('pointerdown', track, true);
      document.removeEventListener('keydown', keyDown);
    };
  }, [effectiveTab, isFullscreen]);
  useEffect(() => {
    if (selectedNodeId && !workflow.nodes.some(n => n.id === selectedNodeId)) setSelectedNodeId(null);
  }, [workflow.nodes, selectedNodeId]);

  // React Flow starts after the drag threshold. Preserve the initial grab point
  // even if the first pointer move covered more than the threshold.
  const grab = useRef<{ x: number; y: number } | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const pointerNodes = useCallback((event: MouseEvent | TouchEvent, anchor: Node, nodes: Node[]) => {
    const moved = nodes.length ? nodes : [anchor];
    const point = 'changedTouches' in event ? event.changedTouches[0] : event;
    if (!point || !grab.current || !origin.current) return moved;
    const cursor = screenToFlowPosition({ x: point.clientX, y: point.clientY });
    const dx = origin.current.x + cursor.x - grab.current.x - anchor.position.x;
    const dy = origin.current.y + cursor.y - grab.current.y - anchor.position.y;
    return moved.map(n => ({ ...n, position: { x: n.position.x + dx, y: n.position.y + dy } }));
  }, [screenToFlowPosition]);
  const [guides, setGuides] = useState<Guide[]>([]);
  const handleNodeDrag = useCallback((event: MouseEvent | TouchEvent, node: Node, nodes: Node[]) => {
    const moved = pointerNodes(event, node, nodes);
    const match = event.altKey ? { dx: 0, dy: 0, guides: [] } : alignment(moved, getNodes(), getZoom());
    setGuides(match.guides);
    const positions = new Map(moved.map(n => [n.id, {
      x: n.position.x + (match.dx ?? 0), y: n.position.y + (match.dy ?? 0),
    }]));
    setRfNodes(prev => prev.map(n => {
      const position = positions.get(n.id);
      return position ? { ...n, position } : n;
    }));
  }, [getNodes, getZoom, setRfNodes, pointerNodes]);

  const handleNodeDragStart = useCallback((_evt: unknown, node: Node, nodes: Node[]) => {
    origin.current = node.position;
    for (const n of nodes?.length ? nodes : [node]) draggingIdsRef.current.add(n.id);
  }, []);

  const handleNodeDragStop = useCallback(
    (event: MouseEvent | TouchEvent, dragged: Node, draggedNodes: Node[]) => {
      setGuides([]);
      const moved = pointerNodes(event, dragged, draggedNodes);
      grab.current = origin.current = null;
      const anchor = moved.find(n => n.id === dragged.id) ?? dragged;
      const wf = workflowRef.current;
      const basePos = needsPixelLayout(wf.nodes)
        ? computeAutoLayout(wf.nodes, wf.edges)
        : Object.fromEntries(wf.nodes.map((n) => [n.id, n.position]));
      // React Flow reports raw positions on drop. Keep the previewed alignment, including off-grid anchors.
      const match = event.altKey ? { dx: 0, dy: 0 } : alignment(moved, getNodes(), getZoom());
      const gridDelta = (v: number) => Math.round(v / CANVAS_SNAP) * CANVAS_SNAP - v;
      const dx = match.dx ?? gridDelta(anchor.position.x);
      const dy = match.dy ?? gridDelta(anchor.position.y);
      const movedPos = new Map(moved.map(m => [m.id, { x: m.position.x + dx, y: m.position.y + dy }]));
      setRfNodes((prev) =>
        prev.map((n) => {
          const pos = movedPos.get(n.id);
          return pos ? { ...n, position: pos } : n;
        }),
      );

      const nextNodes = wf.nodes.map((n) => {
        const pos = movedPos.get(n.id);
        if (pos) return { ...n, position: pos };
        return { ...n, position: basePos[n.id] || n.position };
      });
      for (const m of moved) draggingIdsRef.current.delete(m.id);
      if (moved.every(m => {
        const before = basePos[m.id];
        const after = movedPos.get(m.id);
        return before && after && before.x === after.x && before.y === after.y;
      })) return;
      void onSaveWorkflow({ ...wf, nodes: nextNodes });
    },
    [onSaveWorkflow, setRfNodes, getNodes, getZoom, pointerNodes],
  );

  const [linkNotice, setLinkNotice] = useState('');
  useEffect(() => {
    if (!linkNotice) return;
    const timer = window.setTimeout(() => setLinkNotice(''), 2200);
    return () => window.clearTimeout(timer);
  }, [linkNotice]);
  const linkProblem = useCallback(({ source, target, sourceHandle }: Pick<Connection, 'source' | 'target' | 'sourceHandle'>) => {
    const wf = workflowRef.current;
    const dest = wf.nodes.find(n => n.id === target);
    if (!dest || dest.kind === 'human_input') return tr('起点不能接收连线', 'The start node cannot accept links');
    if (source === target) return tr('不能连接节点自身', 'Cannot connect a node to itself');
    if (wouldCreateCycle(wf.nodes, source, target)) return tr('这条连线会形成循环', 'This link would create a cycle');
    if (dest.dependsOn?.includes(source)) {
      const edge = wf.edges?.find(e => e.source === source && e.target === target);
      if (!sourceHandle || sourceHandle === edge?.sourceHandle) return tr('这两个节点已连接', 'These nodes are already connected');
    }
    return '';
  }, [tr]);
  const handleConnect: OnConnect = useCallback(
    (connection: Connection) => {
      const { source, target, sourceHandle } = connection;
      if (!source || !target) return;
      const wf = workflowRef.current;
      const issue = linkProblem(connection);
      if (issue) { setLinkNotice(issue); return; }

      const nextNodes = wf.nodes.map((n) =>
        n.id === target
          ? {
              ...n,
              dependsOn: (n.dependsOn || []).includes(source)
                ? n.dependsOn
                : [...(n.dependsOn || []), source],
            }
          : n,
      );
      const nextEdges = buildEdgesFromNodes(nextNodes, wf.edges);
      const matched = nextEdges.find((e) => e.source === source && e.target === target);
      if (matched && (sourceHandle === 'true' || sourceHandle === 'false')) {
        matched.sourceHandle = sourceHandle;
        matched.label = sourceHandle === 'true' ? '满足' : '不满足';
      }

      void onSaveWorkflow(
        { ...wf, nodes: nextNodes, edges: nextEdges },
        sourceHandle === 'true'
          ? '已连接「满足」分支'
          : sourceHandle === 'false'
            ? '已连接「不满足」分支'
            : '已连接上下游依赖',
      );
    },
    [onSaveWorkflow, linkProblem],
  );

  // React Flow includes attached edges in the same delete event. Save them as one edit.
  const handleDelete: OnDelete = useCallback(
    ({ nodes, edges }) => {
      const wf = workflowRef.current;
      const removed = new Set(nodes.map(n => n.id));
      const pairs = new Set(edges.map(e => JSON.stringify([e.source, e.target])));
      if (!removed.size && !pairs.size) return;
      const nextNodes = wf.nodes.filter(n => !removed.has(n.id)).map(n => ({
        ...n,
        dependsOn: (n.dependsOn || []).filter(dep =>
          !removed.has(dep) && !pairs.has(JSON.stringify([dep, n.id]))),
      }));
      setSelectedNodeId(id => id && removed.has(id) ? null : id);
      void onSaveWorkflow(
        { ...wf, nodes: nextNodes, edges: buildEdgesFromNodes(nextNodes, wf.edges) },
        removed.size ? tr('已删除节点', 'Nodes removed') : tr('已断开连线', 'Links removed'),
      );
    }, [onSaveWorkflow, tr],
  );

  // Same subscription, different models: heavy thinking on the strong model, routine work on cheaper ones
  const handleTierModels = async () => {
    const wf = workflowRef.current;
    let changed = 0;
    const nextNodes = wf.nodes.map((n) => {
      if (n.kind !== 'llm' || n.model) return n;
      const member = providers.find((p) => p.id === n.providerId);
      if (!member || !isClaudeMember(member)) return n;
      const tier = tierForNode(n);
      changed += 1;
      return { ...n, model: tier, downgradeModel: n.downgradeModel ?? (tier === 'opus' ? 'sonnet' : tier === 'sonnet' ? 'haiku' : undefined) };
    });
    if (changed === 0) {
      window.alert(
        tr(
          '没有可分档的节点：目前只对执行成员是 Claude 命令行、且还没手动设模型的 AI 节点生效。',
          'Nothing to tier: only AI nodes run by the Claude CLI without a model set are changed.',
        ),
      );
      return;
    }
    await onSaveWorkflow({ ...wf, nodes: nextNodes }, tr(`已按难度给 ${changed} 个节点分配模型`, `Tiered ${changed} nodes`));
  };

  useEffect(() => {
    if (!isAnimatingLayout) return;
    const timer = window.setTimeout(() => setIsAnimatingLayout(false), 380);
    return () => window.clearTimeout(timer);
  }, [isAnimatingLayout]);

  const handleAutoLayout = async () => {
    const wf = workflowRef.current;
    const sizes = new Map(getNodes().map(n => [n.id, n.measured ?? {}]));
    const layout = computeAutoLayout(wf.nodes, wf.edges, sizes);
    const changed = wf.nodes.some(n => n.position?.x !== layout[n.id].x || n.position?.y !== layout[n.id].y);
    if (changed) {
      setIsAnimatingLayout(cameraDuration() > 0);
      const nodes = wf.nodes.map(n => ({ ...n, position: layout[n.id] }));
      await onSaveWorkflow({ ...wf, nodes }, tr('已按依赖关系排布', 'Arranged by dependency'));
    }
    requestAnimationFrame(() => {
      if (workflowRef.current.id === wf.id) camera.show('all');
    });
  };

  const handleSaveInspector = async () => {
    if (!selectedNode || !patch || busy) return;
    const { id } = selectedNode;
    const fields = { ...patch };
    for (const key of ['title', 'subtitle', 'conditionPattern', 'targetFilePath', 'httpUrl'] as const) {
      if (fields[key] !== undefined) fields[key] = fields[key].trim();
    }
    if (fields.title === '') fields.title = selectedNode.title;
    setSaving(prev => new Set(prev).add(id));
    try {
      const saved = await onSaveNode({ ...selectedNode, ...fields });
      if (saved && workflowRef.current.id === workflow.id) {
        setDrafts(prev => acknowledge(prev, id, patch));
      }
    } finally {
      if (workflowRef.current.id === workflow.id) setSaving(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const handleDeleteSelectedNode = async () => {
    if (!selectedNode || selectedNode.kind === 'human_input') return;
    const wf = workflowRef.current;
    const result = deleteWorkflowNodeClean(wf, selectedNode.id);
    if (!result) return;
    const { nextNodes, removed } = result;
    setSelectedNodeId(null);
    await onSaveWorkflow(
      { ...wf, nodes: nextNodes, edges: buildEdgesFromNodes(nextNodes, wf.edges) },
      tr(`已删除节点「${removed.title}」`, `Deleted node "${removed.title}"`),
    );
  };

  /** Delete a step from Simple Steps view while cleanly preserving parallel siblings or bridging serial chains */
  const handleDeleteStepById = async (nodeId: string) => {
    const wf = workflowRef.current;
    const result = deleteWorkflowNodeClean(wf, nodeId);
    if (!result) return;
    const { nextNodes: rawNextNodes, removed } = result;
    const layout = computeAutoLayout(rawNextNodes);
    const nextNodes = rawNextNodes.map((n) => ({ ...n, position: layout[n.id] || n.position }));
    if (expandedStepId === nodeId) setExpandedStepId(null);
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
    await onSaveWorkflow(
      { ...wf, nodes: nextNodes, edges: buildEdgesFromNodes(nextNodes, wf.edges) },
      tr(`已删除步骤「${removed.title}」`, `Deleted step "${removed.title}"`),
    );
  };

  const simpleSteps = useMemo(
    () => workflow.nodes.filter((n) => n.kind !== 'human_input'),
    [workflow.nodes],
  );

  // Group simple steps into topological execution waves so parallel branches render side-by-side
  const simpleStepStages = useMemo<WorkflowNodeConfig[][]>(
    () => groupWorkflowStages(workflow.nodes),
    [workflow.nodes],
  );

  const handleAddParallelBranchToNode = async (anchorNodeId: string) => {
    const wf = workflowRef.current;
    const anchor = wf.nodes.find((n) => n.id === anchorNodeId);
    if (!anchor || anchor.kind === 'human_input') return;
    const anchorDeps =
      anchor.dependsOn && anchor.dependsOn.length > 0
        ? [...anchor.dependsOn]
        : wf.nodes.some((n) => n.kind === 'human_input')
          ? [wf.nodes.find((n) => n.kind === 'human_input')!.id]
          : [];
    const sameStageKey = [...anchorDeps].sort().join(',');
    const siblingNodes = wf.nodes.filter(
      (n) =>
        n.kind !== 'human_input' &&
        [...(n.dependsOn || [])].sort().join(',') === sameStageKey,
    );
    const usedProviderIds = new Set(siblingNodes.map((n) => n.providerId).filter(Boolean));
    const onlineProviders = providers.filter((p) => !p.offline);
    const pickedProvider =
      onlineProviders.find((p) => !usedProviderIds.has(p.id)) ||
      providers.find((p) => !usedProviderIds.has(p.id)) ||
      onlineProviders[0] ||
      providers[0];
    const branchIndex = siblingNodes.length + 1;
    const branchLabel = String.fromCharCode(64 + Math.min(26, branchIndex));
    const newId = `step_par_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const newNode: WorkflowNodeConfig = {
      id: newId,
      title: tr(`并行分支 ${branchLabel}`, `Parallel Branch ${branchLabel}`),
      subtitle: tr('与同阶段步骤同时独立执行', 'Runs in parallel with this stage'),
      lane: pickedProvider?.id === 'codex' ? 'codex' : pickedProvider?.id === 'gemini' ? 'gemini' : 'claude',
      kind: 'llm',
      providerId: pickedProvider?.id || '',
      enabled: true,
      dependsOn: anchorDeps,
      position: { x: 0, y: 0 },
      promptTemplate:
        anchor.promptTemplate ||
        '请独立完成以下任务（当前模型：{{providerName}}）：\n\n【任务】\n{{requirement}}\n\n【前序内容】\n{{previousOutput}}',
    };
    // Also connect any existing downstream step that depends on anchor so the new branch feeds into it automatically
    const rawNextNodes = insertParallelBranchClean(wf, anchor.id, newNode);
    const layout = computeAutoLayout(rawNextNodes);
    const nextNodes = rawNextNodes.map((n) => ({ ...n, position: layout[n.id] || n.position }));
    await onSaveWorkflow(
      { ...wf, nodes: nextNodes, edges: buildEdgesFromNodes(nextNodes, wf.edges) },
      tr(`已添加并行分支「${newNode.title}」`, `Added parallel branch "${newNode.title}"`),
    );
  };

  const handleAddNextStepSimple = async (kind: 'llm' | 'human_gate' = 'llm') => {
    const wf = workflowRef.current;
    const lastStage = simpleStepStages[simpleStepStages.length - 1] || [];
    if (lastStage.length === 0) {
      await addNodeToCanvas(kind, 'child');
      return;
    }
    const deps = lastStage.map((n) => n.id);
    if (kind === 'human_gate') {
      const newId = `gate_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const newNode: WorkflowNodeConfig = {
        id: newId,
        title: tr('人工拍板确认', 'Human Approval'),
        subtitle: tr('暂停流程，等你审阅前面产出并决定放行或打回', 'Pause for your review and approval before continuing'),
        lane: 'human',
        kind: 'human_gate',
        providerId: 'human',
        enabled: true,
        dependsOn: deps,
        position: { x: 0, y: 0 },
      };
      const rawNextNodes = [...wf.nodes, newNode];
      const layout = computeAutoLayout(rawNextNodes);
      const nextNodes = rawNextNodes.map((n) => ({ ...n, position: layout[n.id] || n.position }));
      await onSaveWorkflow(
        { ...wf, nodes: nextNodes, edges: buildEdgesFromNodes(nextNodes, wf.edges) },
        tr('已添加「人工拍板确认」节点', 'Added Human Approval gate'),
      );
      return;
    }
    const isMerge = lastStage.length >= 2;
    const usedIds = new Set(lastStage.map((n) => n.providerId).filter(Boolean));
    const onlineProviders = providers.filter((p) => !p.offline);
    const pickedProvider =
      (isMerge ? onlineProviders.find((p) => !usedIds.has(p.id)) : undefined) ||
      onlineProviders[0] ||
      providers[0];
    const newId = `step_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const stepNo = simpleSteps.length + 1;
    const newNode: WorkflowNodeConfig = {
      id: newId,
      title: isMerge
        ? tr('并行汇总与定稿', 'Merge & Synthesize')
        : tr(`步骤 ${stepNo}`, `Step ${stepNo}`),
      subtitle: isMerge
        ? tr(`汇总对比以上 ${lastStage.length} 路并行结果`, `Synthesize ${lastStage.length} parallel outputs`)
        : tr('承接上一步结果继续处理', 'Continues from previous step'),
      lane: pickedProvider?.id === 'codex' ? 'codex' : pickedProvider?.id === 'gemini' ? 'gemini' : 'claude',
      kind: 'llm',
      providerId: pickedProvider?.id || '',
      enabled: true,
      dependsOn: deps,
      position: { x: 0, y: 0 },
      promptTemplate: isMerge
        ? '请综合对比上方所有并行分支的产出，提炼共识与分歧，并给出最终整合结论（当前模型：{{providerName}}）：\n\n【原始任务】\n{{requirement}}\n\n【并行分支产出】\n{{previousOutput}}'
        : '请基于上一步结果继续完成本步处理（当前模型：{{providerName}}）：\n\n【任务】\n{{requirement}}\n\n【上一步产出】\n{{previousOutput}}',
    };
    const rawNextNodes = [...wf.nodes, newNode];
    const layout = computeAutoLayout(rawNextNodes);
    const nextNodes = rawNextNodes.map((n) => ({ ...n, position: layout[n.id] || n.position }));
    await onSaveWorkflow(
      { ...wf, nodes: nextNodes, edges: buildEdgesFromNodes(nextNodes, wf.edges) },
      isMerge
        ? tr('已添加并行汇总步骤', 'Added merge step')
        : tr(`已添加「${newNode.title}」`, `Added "${newNode.title}"`),
    );
  };

  const handleRemoveDependency = async (targetId: string, depId: string) => {
    const wf = workflowRef.current;
    const nextNodes = wf.nodes.map((n) =>
      n.id === targetId
        ? { ...n, dependsOn: (n.dependsOn || []).filter((d) => d !== depId) }
        : n,
    );
    await onSaveWorkflow(
      { ...wf, nodes: nextNodes, edges: buildEdgesFromNodes(nextNodes, wf.edges) },
      '已移除上游连线',
    );
  };

  const stageArtifacts = useMemo(() => {
    if (!run) return [];
    return workflow.nodes
      .map((n) => {
        const st = run.nodes[n.id];
        if (!st?.output?.trim()) return null;
        const prov = providers.find((p) => p.id === n.providerId);
        return {
          id: n.id,
          title: n.title,
          author: st.providerUsed || prov?.shortName || KIND_META[n.kind]?.label || '系统',
          content: st.output,
          status: st.status,
          durationMs: st.durationMs,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [workflow.nodes, run, providers]);

  const activeArtifact =
    stageArtifacts.find((a) => a.id === selectedArtifactId) ||
    stageArtifacts[stageArtifacts.length - 1] ||
    null;

  const isWaitingApproval =
    run?.status === 'waiting_approval' ||
    Object.values(run?.nodes || {}).some((n) => n.status === 'waiting_approval');
  const isWorkflowRunning =
    run?.status === 'running' ||
    workflow.nodes.some((n) => n.enabled !== false && run?.nodes[n.id]?.status === 'running');
  const enabledNodes = workflow.nodes.filter((n) => n.enabled !== false);
  const executableNodes = enabledNodes.filter((node) => node.kind !== 'human_input');
  const progressDone = executableNodes.filter((node) => {
    const status = run?.nodes[node.id]?.status;
    return status === 'completed' || status === 'skipped';
  }).length;
  const progressTotal = executableNodes.length;
  const progressPct = progressTotal ? Math.round((progressDone / progressTotal) * 100) : 0;
  const activeRunNodes = enabledNodes
    .map((n) => ({ node: n, state: run?.nodes[n.id] }))
    .filter(
      (item): item is { node: WorkflowNodeConfig; state: NodeExecutionState } =>
        Boolean(
          item.state &&
            (item.state.status === 'running' ||
              item.state.status === 'queued' ||
              item.state.status === 'waiting_approval' ||
              item.state.status === 'failed'),
        ),
    );
  const activeId = ['waiting_approval', 'running', 'failed', 'queued']
    .map(status => activeRunNodes.find(item => item.state.status === status)?.node.id)
    .find(Boolean);
  selectionKeys.current = e => {
    if (e.key === 'Escape' && batch) { clearSelection(); return true; }
    if (e.key.toLowerCase() !== 'd' || e.shiftKey || handMode || unsavedText) return false;
    const ids = selectedNode && !batch ? [selectedNode.id] : editable.map(n => n.id);
    if (!ids.length) return false;
    duplicateNodes(ids);
    return true;
  };

  const camera = useCanvasCamera(effectiveTab === 'canvas' ? workflow.id : null, activeId ?? selectedNodeId ?? undefined);
  const showProgressStrip = Boolean(
    run &&
      (isWorkflowRunning ||
        isWaitingApproval ||
        activeRunNodes.length > 0 ||
        (Boolean(run.requirement) && progressDone > 0)),
  );
  const selectedNodeState = selectedNode ? run?.nodes[selectedNode.id] : undefined;
  const hasOutput = Boolean(selectedNodeState?.output?.trim());
  const readingOutput = inspectorTab === 'output' && hasOutput;

  // Detect unmerged parallel AI branches so new users don't accidentally run blind parallel dead-ends
  const unmergedParallelLeaves = useMemo(() => {
    const enabled = workflow.nodes.filter((n) => n.enabled !== false);
    const referencedAsUpstream = new Set<string>();
    for (const n of enabled) {
      for (const dep of n.dependsOn || []) referencedAsUpstream.add(dep);
    }
    return enabled.filter(
      (n) =>
        MODEL_NODE_KINDS.has(n.kind) &&
        !referencedAsUpstream.has(n.id),
    );
  }, [workflow.nodes]);

  const collaborationGroups = useMemo(() => parallelCollaborationGroups(workflow), [workflow]);
  const collaborationBranches = collaborationGroups.find((group) => group.some((node) => node.id === selectedNodeId))
    ?? (collaborationGroups.length === 1 ? collaborationGroups[0] : undefined);
  const canAddParallelCollaboration = Boolean(collaborationBranches && hasParallelCollaborators(collaborationBranches));

  const handleAddParallelCollaboration = async () => {
    if (!collaborationBranches) return;
    const current = workflowRef.current;
    const positioned = needsPixelLayout(current.nodes) ? {
      ...current,
      nodes: current.nodes.map((node) => ({ ...node, position: resolvedPositions[node.id] ?? node.position })),
    } : current;
    const next = addParallelCollaboration(positioned, collaborationBranches.map((node) => node.id));
    if (!next) return;
    await onSaveWorkflow(next, tr('已添加并行互审和协作汇总', 'Added parallel peer review and synthesis'));
    setSelectedNodeId(null);
    requestAnimationFrame(() => {
      void fitView({ padding: 0.16, duration: 280 });
    });
  };

  const pickModelIdsForStarter = () => {
    const onlineFirst = providers
      .filter((p) => p.command === 'agent-join')
      .map((p) => p.id);
    const fallback = providers.map((p) => p.id);
    const pool = onlineFirst.length > 0 ? onlineFirst : fallback;
    return {
      a: pool[0] || '',
      b: pool[1] || pool[0] || '',
      c: pool[2] || pool[0] || '',
    };
  };

  const handleAddMergeJudgeNode = async () => {
    if (unmergedParallelLeaves.length < 2) return;
    const wf = workflowRef.current;
    const { c } = pickModelIdsForStarter();
    const id = `judge_${Date.now().toString(36).slice(-5)}`;
    const mergeNode: WorkflowNodeConfig = {
      id,
      title: '汇总与裁决',
      subtitle: '收齐上方所有并行结果，统一对比 / 判分 / 给终稿',
      lane: 'release',
      kind: 'consensus',
      providerId: c,
      enabled: true,
      dependsOn: unmergedParallelLeaves.map((n) => n.id),
      position: { x: 0, y: 0 },
      promptTemplate:
        '你是公正的汇总裁判（当前模型：{{providerName}}）。上游有多路并行成员互相盲跑产出了各自结果，请把所有上游输出放在一起逐项核对、对比优劣或统一判定胜负，并给出清晰结论。\n\n【原始任务】\n{{requirement}}\n\n【上游各路并行输出】\n{{previousOutput}}',
    };
    const nextNodes = [...wf.nodes, mergeNode];
    const layout = computeAutoLayout(nextNodes);
    const positioned = nextNodes.map((n) => ({ ...n, position: layout[n.id] }));
    const nextEdges = buildEdgesFromNodes(positioned, wf.edges);
    await onSaveWorkflow(
      { ...wf, nodes: positioned, edges: nextEdges },
      '已补齐下游「汇总与裁决」节点并自动连线排版',
    );
    setSelectedNodeId(id);
  };

  const handleChainParallelLeaves = async () => {
    if (unmergedParallelLeaves.length < 2) return;
    const wf = workflowRef.current;
    const leafIds = unmergedParallelLeaves.map((n) => n.id);
    const nextNodes = wf.nodes.map((n) => {
      const idx = leafIds.indexOf(n.id);
      if (idx > 0) {
        return { ...n, dependsOn: [leafIds[idx - 1]] };
      }
      return n;
    });
    const layout = computeAutoLayout(nextNodes);
    const positioned = nextNodes.map((n) => ({ ...n, position: layout[n.id] }));
    const nextEdges = buildEdgesFromNodes(positioned);
    await onSaveWorkflow(
      { ...wf, nodes: positioned, edges: nextEdges },
      '已改为串行交接，后一步现在可以看到前一步的完整输出',
    );
  };

  const handleApplyStarterPattern = async (pattern: 'chain' | 'blind_judge' | 'debate') => {
    const wf = workflowRef.current;
    const { a, b, c } = pickModelIdsForStarter();
    const inputNode: WorkflowNodeConfig = {
      id: 'user_requirement',
      title: '任务输入',
      subtitle: '输入任务目标、规则与上下文',
      lane: 'human',
      kind: 'human_input',
      providerId: 'human',
      enabled: true,
      dependsOn: [],
      position: { x: 0, y: 0 },
    };
    let nodes: WorkflowNodeConfig[];
    let desc = '';
    if (pattern === 'chain') {
      desc = '串行接力：A 出初稿 → B 审改优化 → 人工拍板';
      nodes = [
        inputNode,
        {
          id: 'step_draft',
          title: '主笔初稿',
          subtitle: '根据任务输出完整初版方案或内容',
          lane: 'claude',
          kind: 'llm',
          providerId: a,
          enabled: true,
          dependsOn: ['user_requirement'],
          position: { x: 0, y: 1 },
          promptTemplate: '请围绕以下任务完成完整初稿（当前模型：{{providerName}}）：\n\n【任务】\n{{requirement}}',
        },
        {
          id: 'step_refine',
          title: '接力审改',
          subtitle: '基于主笔初稿挑错、补漏并输出精修版',
          lane: 'gemini',
          kind: 'llm',
          providerId: b,
          enabled: true,
          dependsOn: ['step_draft'],
          position: { x: 0, y: 2 },
          promptTemplate: '请审阅上一步初稿，指出问题并直接给出改进后的最终版本（当前模型：{{providerName}}）：\n\n【任务】\n{{requirement}}\n\n【上一步初稿】\n{{previousOutput}}',
        },
        {
          id: 'user_approve',
          title: '人工拍板',
          subtitle: '确认定稿或给出修改意见打回',
          lane: 'human',
          kind: 'human_gate',
          providerId: 'human',
          enabled: true,
          dependsOn: ['step_refine'],
          position: { x: 0, y: 3 },
        },
      ];
    } else if (pattern === 'blind_judge') {
      desc = '并行盲跑 + 汇总裁判：A、B 互不可见各自作答 → 裁判汇总/判分';
      nodes = [
        inputNode,
        {
          id: 'player_a',
          title: '选手 / 视角 A',
          subtitle: '独立完成本方出招或方案（不看对方）',
          lane: 'claude',
          kind: 'llm',
          providerId: a,
          enabled: true,
          dependsOn: ['user_requirement'],
          position: { x: 0, y: 1 },
          promptTemplate: '你是独立参与方 A（当前模型：{{providerName}}）。请只输出你的本方方案 / 出招序列，不要替对手出招，也不要提前替裁判算总分。\n\n【任务与规则】\n{{requirement}}',
        },
        {
          id: 'player_b',
          title: '选手 / 视角 B',
          subtitle: '并行独立完成本方出招或方案（不看对方）',
          lane: 'gemini',
          kind: 'llm',
          providerId: b,
          enabled: true,
          dependsOn: ['user_requirement'],
          position: { x: 1, y: 1 },
          promptTemplate: '你是独立参与方 B（当前模型：{{providerName}}）。请只输出你的本方方案 / 出招序列，不要替对手出招，也不要提前替裁判算总分。\n\n【任务与规则】\n{{requirement}}',
        },
        {
          id: 'judge_final',
          title: '裁判汇总与判分',
          subtitle: '收齐 A、B 两路盲跑输出，统一对比 / 判分',
          lane: 'release',
          kind: 'consensus',
          providerId: c,
          enabled: true,
          dependsOn: ['player_a', 'player_b'],
          position: { x: 0, y: 2 },
          promptTemplate: '你是唯一裁判与汇总者（当前模型：{{providerName}}）。请严格把下方 A、B 两路独立输出逐项配对对比或计分，给出清晰表格与最终结论。\n\n【原始任务】\n{{requirement}}\n\n【A、B 两路输出】\n{{previousOutput}}',
        },
      ];
    } else {
      desc = '双模型多轮对抗：A、B 轮流看到对方上一轮发言进行博弈';
      nodes = [
        inputNode,
        {
          id: 'dual_debate',
          title: '双模型多轮博弈 / 辩论',
          subtitle: 'A 与 B 交替看到对方上一轮内容，展开 2 轮交锋',
          lane: 'claude',
          kind: 'debate',
          providerId: a,
          fixProviderId: b,
          maxRounds: 2,
          enabled: true,
          dependsOn: ['user_requirement'],
          position: { x: 0, y: 1 },
        },
        {
          id: 'final_summary',
          title: '终局裁决与收束',
          subtitle: '复盘多轮交锋记录并给出最终结论',
          lane: 'release',
          kind: 'consensus',
          providerId: c,
          enabled: true,
          dependsOn: ['dual_debate'],
          position: { x: 0, y: 2 },
          promptTemplate: '请复盘上方双模型多轮交锋记录，提炼关键共识、分歧与最终建议（当前模型：{{providerName}}）：\n\n【任务】\n{{requirement}}\n\n【交锋记录】\n{{previousOutput}}',
        },
      ];
    }
    const layout = computeAutoLayout(nodes);
    const positioned = nodes.map((n) => ({ ...n, position: layout[n.id] }));
    const edges = buildEdgesFromNodes(positioned);
    await onSaveWorkflow(
      { ...wf, description: desc, nodes: positioned, edges },
      `已套用「${pattern === 'chain' ? '串行接力' : pattern === 'blind_judge' ? '并行盲跑 + 裁判' : '双模型多轮对抗'}」结构`,
    );
  };

  return (
    <section ref={paneRef} className={`claude-canvas-pane ${isFullscreen ? 'is-fullscreen' : ''}`}>
      <input
        ref={runFileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void onAttachFiles?.(e.target.files);
          }
          e.target.value = '';
        }}
      />
      {/* Claude Canvas Minimalist Header */}
      <header className="cc-header">
        <div className="cc-header-left">
          <button
            ref={canvasPickerBtnRef}
            type="button"
            className={`cc-canvas-picker-btn ${showCanvasMgr ? 'is-open' : ''}`}
            onClick={() => {
              setShowHeaderDeleteConfirm(false);
              setShowSaveTpl(false);
              setShowCanvasMgr((v) => !v);
              setPendingDeleteTplId(null);
            }}
            title={tr('切换或管理已有画布与模板', 'Switch or manage canvases & templates')}
          >
            <Layers size={13} className="cc-picker-icon" />
            <span className="cc-picker-name">{workflow.name}</span>
            {activeTemplate && !activeTemplate.builtin && (
              <span className="cc-picker-badge">{tr('自定义', 'Custom')}</span>
            )}
            <ChevronDown size={13} className="cc-picker-chevron" />
          </button>

          {onCreateBlankCanvas && (
            <button
              type="button"
              className="studio-icon-btn"
              title={tr('新建一个空白自定义画布，从零添加节点与连线', 'Create a blank workflow canvas from scratch')}
              onClick={() => {
                setShowCanvasMgr(false);
                setShowHeaderDeleteConfirm(false);
                void onCreateBlankCanvas();
              }}
            >
              <Plus size={14} />
            </button>
          )}

          <button
            type="button"
            className={`studio-icon-btn ${showSaveTpl ? 'active' : ''}`}
            title={tr('另存当前画布为新模板', 'Save canvas as template')}
            onClick={() => {
              setShowCanvasMgr(false);
              setShowHeaderDeleteConfirm(false);
              setTplNameDraft(`${workflow.name}${tr('（自定义）', ' (Custom)')}`);
              setTplDescDraft(workflow.description || '');
              setShowSaveTpl((v) => !v);
            }}
          >
            <Save size={13} />
          </button>

          {activeTemplate && !activeTemplate.builtin && (
            <button
              type="button"
              className={`cc-delete-canvas-btn ${showHeaderDeleteConfirm ? 'is-active' : ''}`}
              title={tr(`删除当前画布「${activeTemplate.name}」`, `Delete canvas "${activeTemplate.name}"`)}
              onClick={() => {
                setShowCanvasMgr(false);
                setShowSaveTpl(false);
                setShowHeaderDeleteConfirm((v) => !v);
              }}
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>

        <div className="cc-header-right">
          {isSimpleMode ? (
            <div
              className="cc-seg-switch ap-cc-seg"
              style={
                {
                  '--seg-idx': effectiveTab === 'artifacts' ? 1 : 0,
                } as React.CSSProperties
              }
            >
              <span className="ap-seg-slider" aria-hidden="true" />
              <button
                type="button"
                className={effectiveTab === 'steps' ? 'active' : ''}
                onClick={() => setActiveTab('steps')}
              >
                <ListOrdered size={12} />
                <span>{tr('步骤', 'Steps')}</span>
              </button>
              <button
                type="button"
                className={effectiveTab === 'artifacts' ? 'active' : ''}
                onClick={() => setActiveTab('artifacts')}
              >
                <FileText size={12} />
                <span>{tr('产出', 'Output')}{stageArtifacts.length > 0 ? ` (${stageArtifacts.length})` : ''}</span>
              </button>
            </div>
          ) : (
            <div
              className="cc-seg-switch ap-cc-seg is-3way"
              style={
                {
                  '--seg-idx': effectiveTab === 'canvas' ? 0 : effectiveTab === 'steps' ? 1 : 2,
                } as React.CSSProperties
              }
            >
              <span className="ap-seg-slider" aria-hidden="true" />
              <button
                type="button"
                className={effectiveTab === 'canvas' ? 'active' : ''}
                onClick={() => setActiveTab('canvas')}
              >
                <GitBranch size={12} />
                <span>{tr('流程图', 'Flow')}</span>
              </button>
              <button
                type="button"
                className={effectiveTab === 'steps' ? 'active' : ''}
                onClick={() => setActiveTab('steps')}
              >
                <ListOrdered size={12} />
                <span>{tr('步骤', 'Steps')}</span>
              </button>
              <button
                type="button"
                className={effectiveTab === 'artifacts' ? 'active' : ''}
                onClick={() => setActiveTab('artifacts')}
              >
                <FileText size={12} />
                <span>{tr('产出', 'Output')}{stageArtifacts.length > 0 ? ` (${stageArtifacts.length})` : ''}</span>
              </button>
            </div>
          )}

          {effectiveTab !== 'artifacts' && (
            <>
              {isWorkflowRunning && onAbortWorkflow && (
                <button
                  type="button"
                  className="cc-run-btn is-stop"
                  title={tr('停止当前画布工作流执行', 'Stop workflow execution')}
                  onClick={onAbortWorkflow}
                >
                  <Square size={10} fill="currentColor" />
                  <span>{tr('停止', 'Stop')}</span>
                </button>
              )}
              {isWaitingApproval && (
                <button
                  type="button"
                  className="cc-run-btn is-approve"
                  onClick={onOpenApproval}
                >
                  <Hand size={12} />
                  <span>{tr('去拍板', 'Approve')}</span>
                </button>
              )}
              {effectiveTab === 'canvas' && (
                <button
                  type="button"
                  className="cc-run-btn is-primary"
                  disabled={preflightBusy !== null}
                  onClick={() => {
                    if (canLaunchRun) {
                      onRunWorkflow();
                    } else if (isFullscreen) {
                      setShowQuickRunPrompt((v) => !v);
                    } else {
                      onFocusComposer?.();
                    }
                  }}
                >
                  <Play size={11} fill="currentColor" />
                  <span>{isWorkflowRunning ? tr('重跑', 'Rerun') : tr('运行', 'Run')}</span>
                </button>
              )}
            </>
          )}

          <span className="ap-tb-sep" aria-hidden="true" />

          <button
            type="button"
            className="studio-icon-btn"
            title={isFullscreen ? tr('恢复左右分屏', 'Exit fullscreen') : tr('全屏展开画布', 'Expand fullscreen')}
            onClick={onToggleFullscreen}
          >
            {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>

          <button
            type="button"
            className="studio-icon-btn"
            title={tr('关闭画布', 'Close canvas')}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      {showHeaderDeleteConfirm && activeTemplate && !activeTemplate.builtin && (
        <div className="cc-inline-bar cc-danger-bar">
          <Trash2 size={14} className="cc-danger-icon" />
          <span className="cc-danger-text">
            {tr(
              `确定永久删除自定义画布「${activeTemplate.name}」？此操作不可撤销。`,
              `Permanently delete custom canvas "${activeTemplate.name}"? This cannot be undone.`,
            )}
          </span>
          <div className="cc-danger-actions">
            <button
              type="button"
              className="btn btn-sm"
              disabled={deletingTplId !== null}
              onClick={() => setShowHeaderDeleteConfirm(false)}
            >
              {tr('取消', 'Cancel')}
            </button>
            <button
              type="button"
              className="cc-danger-confirm-btn"
              disabled={deletingTplId !== null}
              onClick={() => void handleConfirmDeleteTemplate(activeTemplate.id)}
            >
              {deletingTplId === activeTemplate.id ? tr('删除中…', 'Deleting…') : tr('确认删除', 'Delete')}
            </button>
          </div>
        </div>
      )}

      {showCanvasMgr && (
        <div ref={canvasMgrRef} className="cc-canvas-mgr-popover" role="dialog" aria-label={tr('画布与模板管理', 'Canvas & Template Manager')}>
          <div className="cc-mgr-head">
            <div className="cc-mgr-head-title">
              <span>{tr('画布与模板管理', 'Canvases & Templates')}</span>
              <span className="cc-mgr-count">
                {tr(`${customTemplates.length} 自定义 · ${builtinTemplates.length} 内置`, `${customTemplates.length} custom · ${builtinTemplates.length} preset`)}
              </span>
            </div>
            <button
              type="button"
              className="mini-icon-btn"
              onClick={() => {
                setShowCanvasMgr(false);
                setPendingDeleteTplId(null);
              }}
              aria-label={tr('关闭', 'Close')}
            >
              <X size={13} />
            </button>
          </div>

          <div className="cc-mgr-quick-actions">
            {onCreateBlankCanvas && (
              <button
                type="button"
                className="cc-mgr-action-btn is-primary"
                onClick={() => {
                  setShowCanvasMgr(false);
                  void onCreateBlankCanvas();
                }}
              >
                <Plus size={13} />
                <span>{tr('新建空白画布', 'New Blank Canvas')}</span>
              </button>
            )}
            <button
              type="button"
              className="cc-mgr-action-btn"
              onClick={() => {
                setShowCanvasMgr(false);
                setTplNameDraft(`${workflow.name}${tr('（自定义）', ' (Custom)')}`);
                setTplDescDraft(workflow.description || '');
                setShowSaveTpl(true);
              }}
            >
              <Save size={13} />
              <span>{tr('另存当前画布', 'Save Current')}</span>
            </button>
          </div>

          <div className="cc-mgr-scroll">
            <div className="cc-mgr-section">
              <div className="cc-mgr-section-label">
                <span>{tr('我的自定义画布', 'My Custom Canvases')}</span>
                <span className="cc-mgr-section-num">{customTemplates.length}</span>
              </div>
              {customTemplates.length === 0 ? (
                <div className="cc-mgr-empty">
                  {tr('还没有自定义画布，可点上方「新建空白画布」或复制下方内置模板。', 'No custom canvases yet. Create a blank one or duplicate a preset below.')}
                </div>
              ) : (
                <div className="cc-mgr-list">
                  {customTemplates.map((t) => {
                    const isActive = activeTemplate?.id === t.id;
                    const isConfirming = pendingDeleteTplId === t.id;
                    const isDeleting = deletingTplId === t.id;
                    return (
                      <div key={t.id} className={`cc-mgr-row ${isActive ? 'is-active' : ''} ${isConfirming ? 'is-confirming' : ''}`}>
                        <button
                          type="button"
                          className="cc-mgr-row-main"
                          onClick={() => {
                            setShowCanvasMgr(false);
                            setPendingDeleteTplId(null);
                            if (!isActive) void onApplyTemplate(t.id);
                          }}
                        >
                          <span className={`cc-mgr-dot ${isActive ? 'is-active' : ''}`} />
                          <span className="cc-mgr-row-text">
                            <span className="cc-mgr-row-name">{t.name}</span>
                            <span className="cc-mgr-row-meta">
                              {tr(`${t.workflow.nodes.length} 步`, `${t.workflow.nodes.length} steps`)}
                              {isActive ? tr(' · 当前使用中', ' · Active') : ''}
                            </span>
                          </span>
                        </button>
                        <div className="cc-mgr-row-actions">
                          {isConfirming ? (
                            <>
                              <button
                                type="button"
                                className="cc-mgr-confirm-del-btn"
                                disabled={isDeleting}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleConfirmDeleteTemplate(t.id);
                                }}
                              >
                                {isDeleting ? tr('删除中', 'Deleting') : tr('确认删除', 'Delete')}
                              </button>
                              <button
                                type="button"
                                className="cc-mgr-cancel-btn"
                                disabled={isDeleting}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPendingDeleteTplId(null);
                                }}
                              >
                                {tr('取消', 'Cancel')}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="cc-mgr-del-btn"
                              title={tr(`删除「${t.name}」`, `Delete "${t.name}"`)}
                              onClick={(e) => {
                                e.stopPropagation();
                                setPendingDeleteTplId(t.id);
                              }}
                            >
                              <Trash2 size={12} />
                              <span>{tr('删除', 'Delete')}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="cc-mgr-section">
              <div className="cc-mgr-section-label">
                <span>{tr('系统内置模板', 'Built-in Presets')}</span>
                <span className="cc-mgr-section-hint">{tr('受保护 · 可复制修改', 'Protected · Duplicate to edit')}</span>
              </div>
              <div className="cc-mgr-list">
                {builtinTemplates.map((t) => {
                  const isActive = activeTemplate?.id === t.id;
                  return (
                    <div key={t.id} className={`cc-mgr-row ${isActive ? 'is-active' : ''}`}>
                      <button
                        type="button"
                        className="cc-mgr-row-main"
                        onClick={() => {
                          setShowCanvasMgr(false);
                          setPendingDeleteTplId(null);
                          if (!isActive) void onApplyTemplate(t.id);
                        }}
                      >
                        <span className={`cc-mgr-dot ${isActive ? 'is-active' : ''}`} />
                        <span className="cc-mgr-row-text">
                          <span className="cc-mgr-row-name">{t.name}</span>
                          <span className="cc-mgr-row-meta">
                            {tr(`${t.workflow.nodes.length} 步`, `${t.workflow.nodes.length} steps`)}
                            {isActive ? tr(' · 当前使用中', ' · Active') : ''}
                          </span>
                        </span>
                      </button>
                      <div className="cc-mgr-row-actions">
                        <span className="cc-mgr-builtin-pill">{tr('内置', 'Preset')}</span>
                        <button
                          type="button"
                          className="cc-mgr-copy-btn"
                          title={tr('复制一份为可删除/可编辑的自定义画布', 'Duplicate as editable custom canvas')}
                          onClick={async (e) => {
                            e.stopPropagation();
                            setShowCanvasMgr(false);
                            setPendingDeleteTplId(null);
                            await onSaveAsTemplate(
                              `${t.name}${tr(' 副本', ' Copy')}`,
                              t.description || '',
                              t.workflow,
                            );
                          }}
                        >
                          <Copy size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {showSaveTpl && (
        <div className="cc-inline-bar">
          <input
            className="input"
            style={{ maxWidth: 210, padding: '5px 9px', fontSize: 12 }}
            placeholder={tr('新模板名称', 'Template name')}
            value={tplNameDraft}
            onChange={(e) => setTplNameDraft(e.target.value)}
            autoFocus
          />
          <input
            className="input"
            style={{ flex: 1, padding: '5px 9px', fontSize: 12 }}
            placeholder={tr('简短说明（可选）', 'Short description (optional)')}
            value={tplDescDraft}
            onChange={(e) => setTplDescDraft(e.target.value)}
          />
          <button type="button" className="btn btn-sm" onClick={() => setShowSaveTpl(false)}>
            {tr('取消', 'Cancel')}
          </button>
          <button
            type="button"
            className="btn btn-ink btn-sm"
            disabled={!tplNameDraft.trim()}
            onClick={async () => {
              await onSaveAsTemplate(tplNameDraft.trim(), tplDescDraft.trim());
              setShowSaveTpl(false);
            }}
          >
            {tr('保存模板', 'Save')}
          </button>
        </div>
      )}

      {/* Pre-run Preflight Panel — visible in BOTH Simple Steps and Pro Canvas views */}
      {showPreflight && effectiveTab !== 'artifacts' && (
        <PreflightPanel
          report={preflight}
          busy={preflightBusy}
          error={preflightError}
          nodes={workflow.nodes}
          providers={providers}
          runPending={runPending}
          canStartWorkflow={canLaunchRun}
          onStartWorkflow={() => onRunWorkflow(undefined, false)}
          defaultRepoPath={defaultRepoPath}
          onRecheck={() => onPreflight(false)}
          onLive={() => {
            if (
              window.confirm(
                tr(
                  '真实连通测试会给每个订阅命令行 / API 成员发一句「回复 OK」，会消耗少量额度（订阅额度或 API 费用）。外部 agent 不会被调用。继续？',
                  'The live test sends each subscription CLI / API member a "reply OK" prompt and uses a little quota. External agents are not called. Continue?',
                ),
              )
            ) {
              onPreflight(true);
            }
          }}
          onRunAnyway={onContinueWorkflow}
          onLocate={(id) => {
            setSelectedNodeId(id);
            if (effectiveTab === 'steps') {
              const targetNode = workflow.nodes.find((x) => x.id === id);
              setExpandedStepId(id);
              if (targetNode) {
                setStepTitleDraft(targetNode.title);
                setStepSubDraft(targetNode.subtitle || '');
                setStepPromptDraft(targetNode.promptTemplate || '');
              }
              setLocatedStepId(id);
              window.setTimeout(() => setLocatedStepId((cur) => (cur === id ? null : cur)), 1300);
              requestAnimationFrame(() => {
                const el = document.querySelector(`[data-step-node-id="${id.replace(/"/g, '\\"')}"]`);
                el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              });
            } else {
              void fitView({ nodes: [{ id }], padding: 0.45, duration: 360, maxZoom: 1.05 });
            }
          }}
          onSetFallback={onSetFallback}
          onReplaceNodeMember={onReplaceNodeMember}
          onChangeRepoPath={onChangeRepoPath}
          onPickFolder={onPickFolder}
          onOpenProviders={onOpenProviders}
          onSwitchToFlow={() => {
            if (isSimpleMode) onSwitchToProMode?.();
            setActiveTab('canvas');
          }}
          onToast={onToast}
          onClose={onClosePreflight}
        />
      )}

      {/* ===== VIEW 0: APPLE SHORTCUTS BEGINNER-FRIENDLY SIMPLE STEPS ===== */}
      {effectiveTab === 'steps' && (
        <div className="cc-simple-view">
          <div className="cc-simple-scroll">
            {/* Beginner Quick Builder Card */}
            <div className="cc-simple-hero">
              <div className="cc-simple-hero-head">
                <div>
                  <div className="cc-simple-hero-title">{workflow.name}</div>
                  <div className="cc-simple-hero-sub">
                    {workflow.description ||
                      tr(
                        '按顺序给每一步选好模型，底部输入需求即可一键运行；复杂分支可切到「流程图」。',
                        'Pick a model for each step, enter your task below, and click Run. Switch to Flow for advanced branching.',
                      )}
                  </div>
                </div>
                {onAutoAssignModels && (
                  <button
                    type="button"
                    className="cc-simple-chip is-accent"
                    onClick={() => void onAutoAssignModels()}
                    title={tr('一键把当前就绪的模型自动分配到每一步', 'Auto-assign ready models to every step')}
                  >
                    <Sparkles size={12} />
                    <span>{tr('一键配模型', 'Auto-Assign')}</span>
                  </button>
                )}
              </div>

              {onGenerateWorkflow && (
                <div className="cc-simple-ai-row">
                  <Sparkles size={14} className="cc-simple-ai-ico" />
                  <input
                    className="cc-simple-ai-input"
                    placeholder={tr(
                      '一句话让 AI 帮你搭流程，例如：先写方案再让另一个模型挑错定稿…',
                      'Describe a workflow in plain words, e.g. draft a plan then have another AI review…',
                    )}
                    value={aiPromptText}
                    disabled={aiGenerating}
                    onChange={(e) => setAiPromptText(e.target.value)}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter' && aiPromptText.trim() && !aiGenerating) {
                        setAiGenerating(true);
                        try {
                          await onGenerateWorkflow(aiPromptText.trim(), aiGeneratorId);
                          setAiPromptText('');
                        } finally {
                          setAiGenerating(false);
                        }
                      }
                    }}
                  />
                  {aiGenerating ? (
                    <button
                      type="button"
                      className="cc-simple-ai-btn"
                      onClick={() => {
                        onCancelGenerateWorkflow?.();
                        setAiGenerating(false);
                      }}
                    >
                      <Loader2 size={12} className="spin" />
                      <span>{tr('取消', 'Cancel')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="cc-simple-ai-btn"
                      disabled={!aiPromptText.trim()}
                      onClick={async () => {
                        if (!aiPromptText.trim()) return;
                        setAiGenerating(true);
                        try {
                          await onGenerateWorkflow(aiPromptText.trim(), aiGeneratorId);
                          setAiPromptText('');
                        } finally {
                          setAiGenerating(false);
                        }
                      }}
                    >
                      <span>{tr('AI 搭流程', 'Generate')}</span>
                    </button>
                  )}
                </div>
              )}

              <div className="cc-simple-starters">
                <span className="cc-simple-starters-label">{tr('新手推荐套路：', 'Quick Starters:')}</span>
                <button
                  type="button"
                  className="cc-simple-chip"
                  onClick={() => void handleApplyStarterPattern('chain')}
                >
                  {tr('✍️ 初稿 → 审改 → 拍板', '✍️ Draft → Review → Approve')}
                </button>
                <button
                  type="button"
                  className="cc-simple-chip"
                  onClick={() => void handleApplyStarterPattern('blind_judge')}
                >
                  {tr('⚖️ 双模型盲评 + 汇总', '⚖️ Blind Compare + Judge')}
                </button>
                <button
                  type="button"
                  className="cc-simple-chip"
                  onClick={() => void handleApplyStarterPattern('debate')}
                >
                  {tr('💬 双模型辩论打磨', '💬 Dual-Model Debate')}
                </button>
              </div>
            </div>

            {/* Workflow Completed Success Card in Simple Steps view */}
            {run && run.status === 'completed' && progressTotal > 0 && (
              <div className="cc-complete-banner" role="status">
                <div className="cc-complete-left">
                  <CheckCircle2 size={18} />
                  <div className="cc-complete-text">
                    <strong>{tr('工作流已全部完成', 'Workflow Completed')}</strong>
                    <span>
                      {tr(
                        `已完成 ${progressDone}/${progressTotal} 个步骤，共生成 ${stageArtifacts.length} 份阶段产出。`,
                        `${progressDone}/${progressTotal} steps completed with ${stageArtifacts.length} stage outputs.`,
                      )}
                    </span>
                  </div>
                </div>
                <div className="cc-complete-actions">
                  {stageArtifacts.length > 0 && (
                    <button
                      type="button"
                      className="cc-pf-go-btn"
                      onClick={() => setActiveTab('artifacts')}
                    >
                      <FileText size={12} />
                      <span>{tr(`查看产出 (${stageArtifacts.length})`, `View Output (${stageArtifacts.length})`)}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="cc-pf-fix-btn"
                    onClick={() => void onExportMarkdown()}
                  >
                    <Download size={12} />
                    <span>{tr('导出 Markdown', 'Export MD')}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Live Progress Banner inside Simple View when running */}
            {showProgressStrip && (
              <div className="cc-simple-progress">
                <div className="cc-simple-progress-top">
                  <span>
                    {isWorkflowRunning
                      ? tr(`正在执行中 · 已完成 ${progressDone}/${progressTotal} 步`, `Running · ${progressDone}/${progressTotal} done`)
                      : isWaitingApproval
                        ? tr('等待你拍板确认后继续下一步', 'Waiting for your approval to continue')
                        : tr(`本次流程已完成 ${progressDone}/${progressTotal} 步`, `Finished ${progressDone}/${progressTotal} steps`)}
                  </span>
                  <span className="cc-simple-progress-pct">{progressPct}%</span>
                </div>
                <div className="cc-simple-progress-track">
                  <div className="cc-simple-progress-fill" style={{ width: `${progressPct}%` }} />
                </div>
              </div>
            )}

            {/* Vertical Apple Shortcuts Step Cards (with first-class Parallel Stage Groups) */}
            <div className="cc-simple-list">
              {simpleStepStages.length === 0 ? (
                <div className="cc-simple-empty">
                  <p>{tr('当前还没有步骤。点上方「新手推荐套路」或下方「添加下一步」开始吧。', 'No steps yet. Pick a Quick Starter above or click Add Step below.')}</p>
                </div>
              ) : (
                simpleStepStages.map((stage, stageIdx) => {
                  const isParallelStage = stage.length >= 2;
                  const renderStepCard = (node: WorkflowNodeConfig, branchIdx: number) => {
                    const st = run?.nodes[node.id];
                    const isDisabled = node.enabled === false;
                    const isExpanded = expandedStepId === node.id;
                    const meta = KIND_META[node.kind] || KIND_META.llm;
                    const isModelStep = MODEL_NODE_KINDS.has(node.kind);
                    const hasOutput = Boolean(st?.output?.trim());

                    const openStepEdit = () => {
                      if (isExpanded) {
                        setExpandedStepId(null);
                      } else {
                        setExpandedStepId(node.id);
                        setStepTitleDraft(node.title);
                        setStepSubDraft(node.subtitle || '');
                        setStepPromptDraft(node.promptTemplate || '');
                      }
                    };

                    return (
                      <div
                        key={node.id}
                        data-step-node-id={node.id}
                        className={`cc-step-card ${isParallelStage ? 'is-parallel-card' : ''} ${isDisabled ? 'is-disabled' : ''} ${locatedStepId === node.id ? 'is-located-pulse' : ''} ${st?.status ? `status-${st.status}` : ''}`}
                      >
                        <div className="cc-step-top">
                          <span
                            className={`cc-step-num ${st?.status ? `status-${st.status}` : ''}`}
                            style={
                              !st?.status && !isDisabled
                                ? { background: `${meta.color}1c`, color: meta.color }
                                : undefined
                            }
                          >
                            {st?.status === 'completed' ? (
                              <CheckCircle2 size={14} />
                            ) : st?.status === 'running' ? (
                              isModelStep ? <ThinkingOrb size={19} /> : <Loader2 size={13} className="spin" />
                            ) : st?.status === 'failed' ? (
                              <AlertCircle size={14} />
                            ) : isParallelStage ? (
                              String.fromCharCode(65 + Math.min(25, branchIdx))
                            ) : (
                              stageIdx + 1
                            )}
                          </span>

                          <div className="cc-step-info">
                            <div className="cc-step-title-row">
                              <span className="cc-step-title">{node.title}</span>
                              <span className="cc-step-kind-pill">{meta.label}</span>
                            </div>
                            {node.subtitle && <div className="cc-step-sub">{node.subtitle}</div>}
                          </div>

                          <div className="cc-step-controls">
                            {!isParallelStage && (
                              <button
                                type="button"
                                className="cc-step-parallel-btn"
                                title={tr('在这一步旁边新增一个并行执行的分支模型', 'Add a parallel branch alongside this step')}
                                onClick={() => void handleAddParallelBranchToNode(node.id)}
                              >
                                <GitFork size={11} />
                                <span>{tr('并行', 'Parallel')}</span>
                              </button>
                            )}

                            <button
                              type="button"
                              role="switch"
                              aria-checked={!isDisabled}
                              className={`pill-switch ${!isDisabled ? 'on' : ''}`}
                              title={isDisabled ? tr('启用这一步', 'Enable step') : tr('跳过这一步', 'Skip step')}
                              onClick={() => handleQuickToggleEnabled(node.id)}
                            >
                              <span className="pill-switch-thumb" />
                            </button>

                            <button
                              type="button"
                              className={`cc-step-edit-btn ${isExpanded ? 'active' : ''}`}
                              onClick={openStepEdit}
                            >
                              <span>{isExpanded ? tr('收起', 'Done') : tr('编辑', 'Edit')}</span>
                              <ChevronDown size={12} className={`cc-step-chev ${isExpanded ? 'is-open' : ''}`} />
                            </button>

                            <button
                              type="button"
                              className="cc-step-del-btn"
                              title={tr(`删除「${node.title}」`, `Delete "${node.title}"`)}
                              onClick={() => void handleDeleteStepById(node.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>

                        {(isModelStep || hasOutput || st?.status === 'running' || st?.status === 'waiting_approval') && (
                          <div className="cc-step-bar">
                            {isModelStep && (
                              <label className="cc-step-model-pick">
                                <span className="cc-step-model-label">{tr('负责模型', 'Model')}</span>
                                <select
                                  value={node.providerId || ''}
                                  disabled={isDisabled}
                                  onChange={(e) => handleQuickModelChange(node.id, e.target.value)}
                                >
                                  <option value="">{tr('自动分配在线模型', 'Auto pick online model')}</option>
                                  {providers.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.shortName}
                                      {p.offline ? tr(' (离线)', ' (offline)') : ''}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}

                            {st?.status === 'running' && (
                              <span className="cc-step-live-tag is-running">
                                <WorkflowNodeLive state={st} now={nowTick} />
                              </span>
                            )}

                            {st?.status === 'waiting_approval' && (
                              <button
                                type="button"
                                className="cc-step-action-link is-warn"
                                onClick={onOpenApproval}
                              >
                                <Hand size={12} />
                                <span>{tr('去拍板确认 →', 'Approve →')}</span>
                              </button>
                            )}

                            {hasOutput && (
                              <button
                                type="button"
                                className="cc-step-action-link"
                                onClick={() => handleOpenArtifact(node.id)}
                              >
                                <FileText size={12} />
                                <span>{tr('查看结果 →', 'View Output →')}</span>
                              </button>
                            )}
                          </div>
                        )}

                        {isExpanded && (
                          <div className="cc-step-drawer">
                            <div className="cc-step-field">
                              <label>{tr('步骤名称', 'Step Name')}</label>
                              <input
                                className="input"
                                value={stepTitleDraft}
                                onChange={(e) => setStepTitleDraft(e.target.value)}
                              />
                            </div>
                            <div className="cc-step-field">
                              <label>{tr('简短说明', 'Summary')}</label>
                              <input
                                className="input"
                                value={stepSubDraft}
                                placeholder={tr('一句话说明这一步的作用', 'Short summary of this step')}
                                onChange={(e) => setStepSubDraft(e.target.value)}
                              />
                            </div>
                            {isModelStep && (
                              <div className="cc-step-field">
                                <label>{tr('给模型的具体要求（提示词）', 'Instructions for AI')}</label>
                                <textarea
                                  className="textarea"
                                  rows={3}
                                  value={stepPromptDraft}
                                  placeholder={tr('描述希望模型在这一步输出什么内容…', 'What should the AI produce in this step?')}
                                  onChange={(e) => setStepPromptDraft(e.target.value)}
                                />
                              </div>
                            )}
                            <div className="cc-step-drawer-foot">
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                onClick={() => void handleDeleteStepById(node.id)}
                              >
                                <Trash2 size={12} />
                                <span>{tr('删除这一步', 'Remove Step')}</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={async () => {
                                  await onSaveNode({
                                    ...node,
                                    title: stepTitleDraft.trim() || node.title,
                                    subtitle: stepSubDraft.trim(),
                                    ...(isModelStep ? { promptTemplate: stepPromptDraft } : {}),
                                  });
                                  setExpandedStepId(null);
                                }}
                              >
                                {tr('保存修改', 'Save')}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  };

                  return (
                    <React.Fragment key={`stage-${stageIdx}-${stage.map((n) => n.id).join('_')}`}>
                      {stageIdx > 0 && (
                        <div className="cc-step-connector" aria-hidden="true">
                          <ArrowDown size={13} />
                        </div>
                      )}
                      {isParallelStage ? (
                        <div className="cc-parallel-group">
                          <div className="cc-parallel-group-head">
                            <span className="cc-parallel-group-title">
                              <GitFork size={12} />
                              <span>
                                {tr(
                                  `第 ${stageIdx + 1} 阶段 · 并行执行（${stage.length} 路同时跑）`,
                                  `Stage ${stageIdx + 1} · Parallel (${stage.length} branches)`,
                                )}
                              </span>
                            </span>
                            <button
                              type="button"
                              className="cc-parallel-add-branch-btn"
                              onClick={() => void handleAddParallelBranchToNode(stage[0].id)}
                              title={tr('在这个并行阶段再增加一路同时运行的模型', 'Add another parallel branch to this stage')}
                            >
                              <Plus size={11} />
                              <span>{tr('再加一路', 'Add Branch')}</span>
                            </button>
                          </div>
                          <div className="cc-parallel-grid">
                            {stage.map((node, branchIdx) => renderStepCard(node, branchIdx))}
                          </div>
                        </div>
                      ) : (
                        renderStepCard(stage[0], 0)
                      )}
                    </React.Fragment>
                  );
                })
              )}

              <div className="cc-simple-add-row">
                <div className="cc-simple-add-btns">
                  <button
                    type="button"
                    className="cc-simple-add-btn"
                    onClick={() => void handleAddNextStepSimple()}
                  >
                    <Plus size={14} />
                    <span>
                      {(simpleStepStages[simpleStepStages.length - 1]?.length || 0) >= 2
                        ? tr(
                            `添加汇总下一步（合并以上 ${simpleStepStages[simpleStepStages.length - 1].length} 路并行）`,
                            `Add Merge Step (${simpleStepStages[simpleStepStages.length - 1].length} branches)`,
                          )
                        : tr('添加下一步（顺序执行）', 'Add Next Step (Sequential)')}
                    </span>
                  </button>
                  {simpleStepStages.length > 0 && (
                    <button
                      type="button"
                      className="cc-simple-add-btn is-parallel"
                      onClick={() =>
                        void handleAddParallelBranchToNode(
                          simpleStepStages[simpleStepStages.length - 1][0].id,
                        )
                      }
                      title={tr('在最后一个阶段新增一路并行分支，自动挑选不同模型同时运行', 'Add a parallel branch to the last stage')}
                    >
                      <GitFork size={13} />
                      <span>{tr('加一路并行', 'Add Parallel')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="cc-simple-add-btn is-gate"
                    onClick={() => void handleAddNextStepSimple('human_gate')}
                    title={tr('添加人工拍板节点：运行到这里自动暂停，等你审阅确认后再继续', 'Add a Human Approval gate to pause for your sign-off')}
                  >
                    <Hand size={13} />
                    <span>{tr('加人工拍板', 'Add Approval')}</span>
                  </button>
                </div>
                <button
                  type="button"
                  className="cc-simple-pro-link"
                  onClick={() => {
                    if (isSimpleMode) {
                      onSwitchToProMode?.();
                    }
                    setActiveTab('canvas');
                  }}
                >
                  <GitBranch size={12} />
                  <span>
                    {isSimpleMode
                      ? tr('需要条件分支或自由连线？切换到「专业模式」→', 'Need conditional branches & free wiring? Switch to Pro →')
                      : tr('需要条件 / 自由拖线？切到「流程图」→', 'Need custom wiring? Switch to Flow →')}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Sticky Frosted Bottom Run Bar:
              - Split-screen: unified single input lives in the main composer on the left; show live preview + 1-click Run
              - Fullscreen: main composer is hidden, so mirror the exact same unified composerInput + attachments here */}
          <div
            className={`cc-simple-runbar-wrap ${isRunBarDragOver ? 'is-dragover' : ''}`}
            onDragOver={(e) => {
              if (onAttachFiles && e.dataTransfer?.types?.includes('Files')) {
                e.preventDefault();
                setIsRunBarDragOver(true);
              }
            }}
            onDragLeave={() => setIsRunBarDragOver(false)}
            onDrop={handleRunBarDrop}
          >
            {isFullscreen && pendingAttachments.length > 0 && (
              <div className="cc-run-attachments">
                {pendingAttachments.map((att) => {
                  const isImg = Boolean(att.mimeType?.startsWith('image/') && att.url);
                  return (
                    <span key={att.id} className="cc-run-att-chip" title={att.name}>
                      {isImg ? (
                        <img src={att.url} alt={att.name} className="cc-run-att-thumb" />
                      ) : (
                        <Paperclip size={11} />
                      )}
                      <span className="cc-run-att-name">{att.name}</span>
                      {onRemoveAttachment && (
                        <button
                          type="button"
                          className="cc-run-att-del"
                          aria-label={tr(`移除 ${att.name}`, `Remove ${att.name}`)}
                          onClick={() => onRemoveAttachment(att.id)}
                        >
                          <X size={10} />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            )}

            <div className="cc-simple-runbar">
              {isFullscreen ? (
                <>
                  {onAttachFiles && (
                    <button
                      type="button"
                      className={`cc-run-attach-btn ${pendingAttachments.length > 0 ? 'has-files' : ''}`}
                      disabled={uploadingFiles}
                      title={tr(
                        '添加文件、文档或图片作为本次工作流输入（也支持拖拽或 Ctrl+V 粘贴）',
                        'Attach files or images as workflow input (drag & drop or paste supported)',
                      )}
                      onClick={() => runFileInputRef.current?.click()}
                    >
                      {uploadingFiles ? <Loader2 size={14} className="spin" /> : <Paperclip size={14} />}
                      {pendingAttachments.length > 0 && (
                        <span className="cc-run-att-badge">{pendingAttachments.length}</span>
                      )}
                    </button>
                  )}
                  <input
                    ref={simpleRunInputRef}
                    className="cc-simple-run-input"
                    placeholder={
                      pendingAttachments.length > 0
                        ? tr(`已附带 ${pendingAttachments.length} 个文件，可补充任务说明或直接运行…`, `${pendingAttachments.length} file(s) attached — add instructions or click Run…`)
                        : tr('输入任务需求，或点左侧曲别针 / 拖入文件与截图…', 'Enter task prompt, attach files, or drop/paste images…')
                    }
                    value={composerInput}
                    onChange={(e) => onChangeComposerInput?.(e.target.value)}
                    onPaste={handleRunBarPaste}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && canLaunchRun && preflightBusy === null) {
                        onRunWorkflow(undefined, false);
                      }
                    }}
                  />
                </>
              ) : (
                <button
                  type="button"
                  className={`cc-unified-preview-btn ${canLaunchRun ? 'is-ready' : ''}`}
                  onClick={() => onFocusComposer?.()}
                  title={tr('点击聚焦到左侧统一输入框编辑任务或管理附件', 'Click to focus the unified composer on the left')}
                >
                  <span className={`cc-unified-dot ${canLaunchRun ? 'is-ready' : ''}`} />
                  <span className="cc-unified-text">
                    {trimmedComposerInput
                      ? tr(`已输入：「${trimmedComposerInput.slice(0, 36)}${trimmedComposerInput.length > 36 ? '…' : ''}」`, `Ready: "${trimmedComposerInput.slice(0, 36)}${trimmedComposerInput.length > 36 ? '…' : ''}"`)
                      : pendingAttachments.length > 0
                        ? tr(`已附带 ${pendingAttachments.length} 个文件，可直接运行`, `${pendingAttachments.length} file(s) attached — ready to run`)
                        : tr('← 在左侧统一输入框写任务或传附件', '← Type task or attach files in composer')}
                  </span>
                  {trimmedComposerInput && pendingAttachments.length > 0 && (
                    <span className="cc-unified-att-pill">
                      <Paperclip size={10} />
                      <span>{pendingAttachments.length}</span>
                    </span>
                  )}
                </button>
              )}

              {isWorkflowRunning && onAbortWorkflow ? (
                <button
                  type="button"
                  className="cc-run-btn is-stop"
                  onClick={onAbortWorkflow}
                >
                  <Square size={11} fill="currentColor" />
                  <span>{tr('停止运行', 'Stop')}</span>
                </button>
              ) : (
                <>
                  {!isSimpleMode && (
                    <button
                      type="button"
                      className="cc-simple-dry-btn"
                      disabled={preflightBusy !== null}
                      title={tr('不调用真实模型、0 消耗演练流程顺序', 'Dry-run without calling real models')}
                      onClick={() => {
                        if (!canLaunchRun) {
                          if (isFullscreen) simpleRunInputRef.current?.focus();
                          onFocusComposer?.();
                          return;
                        }
                        onRunWorkflow(undefined, true);
                      }}
                    >
                      {tr('演练', 'Dry Run')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="cc-run-btn is-primary"
                    disabled={preflightBusy !== null}
                    onClick={() => {
                      if (!canLaunchRun) {
                        if (isFullscreen) simpleRunInputRef.current?.focus();
                        onFocusComposer?.();
                        return;
                      }
                      onRunWorkflow(undefined, false);
                    }}
                  >
                    <Play size={11} fill="currentColor" />
                    <span>
                      {preflightBusy !== null
                        ? tr('检查中…', 'Checking…')
                        : isEn
                          ? `Run (${executableNodes.length})`
                          : `开始运行（${executableNodes.length}步）`}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===== VIEW 1: INTERACTIVE VISUAL WORKFLOW CANVAS (EXPERT FLOWCHART) ===== */}
      {effectiveTab === 'canvas' && (
        <div className="cc-stage">
          {showAiBar && onGenerateWorkflow && (
            <div className="cc-quick-run-bar">
              {onChangeAiGeneratorId && (
                <select
                  className="input wf-ai-gen-select"
                  title={tr('选择负责设计工作流的 AI 模型或成员', 'Choose which AI designs the workflow')}
                  value={aiGeneratorId}
                  disabled={aiGenerating}
                  onChange={(e) => onChangeAiGeneratorId(e.target.value)}
                >
                  <option value="auto">{tr('✨ 自动选择 AI', '✨ Auto Select AI')}</option>
                  {aiGeneratorOptions.some((o) => o.group === 'agent') && (
                    <optgroup label={tr('在线成员（实时调用）', 'Online Members (Live)')}>
                      {aiGeneratorOptions
                        .filter((o) => o.group === 'agent')
                        .map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                    </optgroup>
                  )}
                  {aiGeneratorOptions.some((o) => o.group === 'api') && (
                    <optgroup label={tr('模型池 API', 'Model Pool API')}>
                      {aiGeneratorOptions
                        .filter((o) => o.group === 'api')
                        .map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                    </optgroup>
                  )}
                  <option value="local">{tr('⚡ 本地规则秒生（0 消耗）', '⚡ Local Instant (0 tokens)')}</option>
                </select>
              )}
              <input
                className="input"
                style={{ flex: 1, padding: '6px 10px', fontSize: 12.5 }}
                placeholder={tr(
                  '一句话描述想要的工作流，如：生成3视角产品评审流并加人工拍板；或在当前流程加一步安全审查...',
                  'Describe your workflow, e.g. 3-perspective review with approval, or add a security check step...',
                )}
                value={aiPromptText}
                autoFocus
                disabled={aiGenerating}
                onChange={(e) => setAiPromptText(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && aiPromptText.trim() && !aiGenerating) {
                    setAiGenerating(true);
                    try {
                      await onGenerateWorkflow(aiPromptText.trim(), aiGeneratorId);
                      setAiPromptText('');
                      setShowAiBar(false);
                    } finally {
                      setAiGenerating(false);
                    }
                  } else if (e.key === 'Escape') {
                    setShowAiBar(false);
                  }
                }}
              />
              {aiGenerating ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  title={tr('若成员端弹出了确认框，可切去点允许，或点此立即取消等待', 'Approve the dialog in the agent window or cancel waiting')}
                  onClick={() => {
                    onCancelGenerateWorkflow?.();
                    setAiGenerating(false);
                  }}
                >
                  <Loader2 size={12} className="spin" />
                  {tr('取消等待', 'Cancel')}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-ink btn-sm"
                  disabled={!aiPromptText.trim()}
                  onClick={async () => {
                    setAiGenerating(true);
                    try {
                      await onGenerateWorkflow(aiPromptText.trim(), aiGeneratorId);
                      setAiPromptText('');
                      setShowAiBar(false);
                    } finally {
                      setAiGenerating(false);
                    }
                  }}
                >
                  <Sparkles size={12} />
                  {tr('生成并应用', 'Generate')}
                </button>
              )}
              <button
                type="button"
                className="mini-icon-btn"
                onClick={() => {
                  if (aiGenerating) {
                    onCancelGenerateWorkflow?.();
                    setAiGenerating(false);
                  }
                  setShowAiBar(false);
                }}
              >
                <X size={13} />
              </button>
            </div>
          )}

          {isFullscreen && showQuickRunPrompt && (
            <div
              className={`cc-quick-run-wrap ${isRunBarDragOver ? 'is-dragover' : ''}`}
              onDragOver={(e) => {
                if (onAttachFiles && e.dataTransfer?.types?.includes('Files')) {
                  e.preventDefault();
                  setIsRunBarDragOver(true);
                }
              }}
              onDragLeave={() => setIsRunBarDragOver(false)}
              onDrop={handleRunBarDrop}
            >
              {pendingAttachments.length > 0 && (
                <div className="cc-run-attachments is-compact">
                  {pendingAttachments.map((att) => {
                    const isImg = Boolean(att.mimeType?.startsWith('image/') && att.url);
                    return (
                      <span key={att.id} className="cc-run-att-chip" title={att.name}>
                        {isImg ? (
                          <img src={att.url} alt={att.name} className="cc-run-att-thumb" />
                        ) : (
                          <Paperclip size={11} />
                        )}
                        <span className="cc-run-att-name">{att.name}</span>
                        {onRemoveAttachment && (
                          <button
                            type="button"
                            className="cc-run-att-del"
                            aria-label={tr(`移除 ${att.name}`, `Remove ${att.name}`)}
                            onClick={() => onRemoveAttachment(att.id)}
                          >
                            <X size={10} />
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}
              <div className="cc-quick-run-bar">
                {onAttachFiles && (
                  <button
                    type="button"
                    className={`cc-run-attach-btn ${pendingAttachments.length > 0 ? 'has-files' : ''}`}
                    disabled={uploadingFiles}
                    title={tr('添加文件或图片作为工作流输入（支持拖拽 / 粘贴）', 'Attach files or images (drag & drop or paste)')}
                    onClick={() => runFileInputRef.current?.click()}
                  >
                    {uploadingFiles ? <Loader2 size={13} className="spin" /> : <Paperclip size={13} />}
                    {pendingAttachments.length > 0 && (
                      <span className="cc-run-att-badge">{pendingAttachments.length}</span>
                    )}
                  </button>
                )}
                <input
                  className="input"
                  style={{ flex: 1, padding: '6px 10px', fontSize: 12.5 }}
                  placeholder={
                    pendingAttachments.length > 0
                      ? tr(`已附带 ${pendingAttachments.length} 个文件，补充说明或回车直接运行...`, `${pendingAttachments.length} file(s) attached — press Enter to run...`)
                      : tr('输入任务需求、粘贴截图或点左侧曲别针添加附件，回车运行...', 'Enter task prompt or attach files, press Enter to run...')
                  }
                  value={composerInput}
                  autoFocus
                  onChange={(e) => onChangeComposerInput?.(e.target.value)}
                  onPaste={handleRunBarPaste}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && canLaunchRun && preflightBusy === null) {
                      onRunWorkflow(undefined, false);
                      setShowQuickRunPrompt(false);
                    } else if (e.key === 'Escape') {
                      setShowQuickRunPrompt(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-ink btn-sm"
                  disabled={!canLaunchRun || preflightBusy !== null}
                  onClick={() => {
                    onRunWorkflow(undefined, false);
                    setShowQuickRunPrompt(false);
                  }}
                >
                  {tr('启动', 'Start')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!canLaunchRun || preflightBusy !== null}
                  title={tr('仅演练画布节点流转，不调用真实模型、不消耗额度', 'Dry-run node transitions without calling real models')}
                  onClick={() => {
                    onRunWorkflow(undefined, true);
                    setShowQuickRunPrompt(false);
                  }}
                >
                  {tr('演练', 'Dry Run')}
                </button>
                <button
                  type="button"
                  className="mini-icon-btn"
                  onClick={() => setShowQuickRunPrompt(false)}
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          )}

          {/* Optional Compact Usage Cheat Sheet */}
          {showUsageGuide && (
            <div className="cc-usage-guide">
              <div className="cc-usage-guide-head">
                <strong>{tr('30 秒看懂画布连线规则（新手必看）', '30-Second Canvas Wiring Guide')}</strong>
                <button
                  type="button"
                  className="mini-icon-btn"
                  onClick={() => setShowUsageGuide(false)}
                >
                  <X size={13} />
                </button>
              </div>
              <ul>
                <li>
                  {isEn ? (
                    <>
                      <strong>Serial (A → B)</strong>: B receives A's full output — ideal for Draft → Review → Approve.
                    </>
                  ) : (
                    <>
                      <strong>串行连线（A → B）</strong>：B 会自动拿到 A 的完整输出，适合「初稿 → 审改 → 拍板」。
                    </>
                  )}
                </li>
                <li>
                  {isEn ? (
                    <>
                      <strong>Parallel (A ‖ B)</strong> runs each branch on the shared inputs. <strong>Parallel collaboration</strong> adds a round where every member reads the finished branch outputs and revises their part before synthesis.
                    </>
                  ) : (
                    <>
                      <strong>并行分支（A ‖ B）</strong>共享上游输入，各自完成本轮任务。点击<strong>「并行协作」</strong>可加一轮互审，让原成员读齐各分支产出、补充各自部分，再汇总。
                    </>
                  )}
                </li>
                <li>
                  {isEn ? (
                    <>
                      <strong>Dual Debate (<code>Debate</code> node)</strong>: Lets two models take turns seeing each other's previous move directly.
                    </>
                  ) : (
                    <>
                      <strong>双模型对抗（<code>对抗/辩论</code> 节点）</strong>：想让两家轮流看到对方上一手并直接交锋，用对抗节点一步搞定。
                    </>
                  )}
                </li>
                <li>
                  {isEn ? (
                    <>
                      <strong>Role Tip</strong>: Click any node to edit its Prompt Template (assigning Player A / Player B / Judge) and target model on the right.
                    </>
                  ) : (
                    <>
                      <strong>分工小贴士</strong>：点击任意节点即可在右侧修改它的「提示词模板」（明确它扮演选手 A / 选手 B / 裁判）与执行模型。
                    </>
                  )}
                </li>
              </ul>
              <div className="cc-advice-actions">
                <span className="cc-advice-label">{tr('一键套用结构：', 'Quick Patterns:')}</span>
                <button type="button" className="cc-tool-btn" onClick={() => void handleApplyStarterPattern('chain')}>
                  {tr('串行接力', 'Serial Relay')}
                </button>
                <button type="button" className="cc-tool-btn" onClick={() => void handleApplyStarterPattern('blind_judge')}>
                  {tr('并行盲跑 + 裁判', 'Blind Parallel + Judge')}
                </button>
                <button type="button" className="cc-tool-btn" onClick={() => void handleApplyStarterPattern('debate')}>
                  {tr('双模型对抗', 'Dual Debate')}
                </button>
              </div>
            </div>
          )}

          {/* ReactFlow Interactive Graph */}
          <div
            ref={camera.wrap}
            onPointerDownCapture={event => {
              trace.clear();
              if (event.isPrimary) grab.current = screenToFlowPosition({ x: event.clientX, y: event.clientY });
            }}
            className={`cc-flow-wrap ${handMode ? 'cc-pan' : ''} ${isAnimatingLayout ? 'is-animating-layout' : ''}`}
            onDragOver={(e) => {
              if (onImportWorkflow && e.dataTransfer.types.includes('Files')) e.preventDefault();
            }}
            onDrop={(e) => {
              const file = e.dataTransfer.files?.[0];
              if (!onImportWorkflow || !file || !/\.json$/i.test(file.name)) return;
              e.preventDefault();
              void file.text().then((text) => setImportDraft({ text, fileName: file.name }));
            }}
          >
            {/* Hints and the run HUD float over the canvas, so the canvas never jumps when they come and go */}
            <div className="cc-flow-overlays">
              {/* Smart Topology Advisor (catches unmerged blind parallel branches OR bare starter canvas) */}
              {!isWorkflowRunning && unmergedParallelLeaves.length >= 2 && (
                <div className="cc-advice-bar is-warn">
                  <div className="cc-advice-text">
                    <span>
                      {tr(
                        `当前有 ${unmergedParallelLeaves.length} 个分支尚未汇合。`,
                        `${unmergedParallelLeaves.length} branches have no downstream merge.`,
                      )}
                    </span>
                    {collaborationGroups.length > 0 && !canAddParallelCollaboration && (
                      <span> {collaborationBranches
                        ? tr('给每条分支选成员，至少选两位不同成员。', 'Assign every branch and use at least two different members.')
                        : tr('点选一条分支来选择要协作的分组。', 'Select a branch to choose its collaboration group.')}</span>
                    )}
                  </div>
                  <div className="cc-advice-actions">
                    {collaborationGroups.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ink"
                        disabled={!canAddParallelCollaboration}
                        onClick={() => void handleAddParallelCollaboration()}
                      >
                        {tr('并行协作', 'Parallel collaboration')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleAddMergeJudgeNode()}
                    >
                      {tr('+ 一键补下游汇总 / 裁判', '+ Add Merge / Judge')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleChainParallelLeaves()}
                    >
                      {tr('改为串行交接', 'Chain Serially')}
                    </button>
                  </div>
                </div>
              )}

              {!isWorkflowRunning &&
                unmergedParallelLeaves.length < 2 &&
                workflow.nodes.length <= 2 &&
                !showUsageGuide && (
                  <div className="cc-advice-bar is-guide">
                    <div className="cc-advice-text">
                      <strong>{tr('快速搭画布：', 'Quick Start: ')}</strong>
                      <span>{tr('选一种协作结构起步，或点上方「AI 生成」一句话自动搭好分工：', 'Pick a starter topology, or use AI Build above:')}</span>
                    </div>
                    <div className="cc-advice-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleApplyStarterPattern('chain')}
                      >
                        {tr('串行接力', 'Serial Relay')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ink"
                        onClick={() => void handleApplyStarterPattern('blind_judge')}
                      >
                        {tr('并行盲跑 + 裁判', 'Blind Parallel + Judge')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleApplyStarterPattern('debate')}
                      >
                        {tr('双模型对抗', 'Dual Debate')}
                      </button>
                    </div>
                  </div>
                )}

              {/* Live Workflow Run Progress HUD (mirrors chatroom waiting tray right inside canvas) */}
              {showProgressStrip && (
                <div
                  className={`cc-run-progress-bar ${
                    isWorkflowRunning
                      ? 'is-running'
                      : isWaitingApproval
                        ? 'is-waiting'
                        : activeRunNodes.some((x) => x.state.status === 'failed')
                          ? 'is-failed'
                          : 'is-done'
                  }`}
                  role="region"
                  aria-label={tr('工作流实时进展', 'Workflow live progress')}
                >
                  <div className="cc-rp-top">
                    <div className="cc-rp-summary" role="status">
                      <span className="cc-rp-dot" />
                      <strong>
                        {isWorkflowRunning
                          ? tr(
                              `画布运行中 · ${activeRunNodes.filter((x) => x.state.status === 'running').length} 个节点执行中`,
                              `Canvas Running · ${activeRunNodes.filter((x) => x.state.status === 'running').length} active`,
                            )
                          : isWaitingApproval
                            ? tr('画布已暂停 · 等待人工拍板', 'Paused · Awaiting Approval')
                            : activeRunNodes.some((x) => x.state.status === 'failed')
                              ? tr('画布执行有节点失败', 'Canvas Run Has Failures')
                              : tr('画布已全部完成', 'Canvas Completed')}
                      </strong>
                      <span className="cc-rp-count">
                        {tr(`节点已处理 ${progressDone}/${progressTotal}`, `${progressDone}/${progressTotal} nodes resolved`)}
                      </span>
                    </div>

                    <div className="cc-rp-track-wrap">
                      <div className="cc-rp-track">
                        <div
                          className="cc-rp-fill"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      {stageArtifacts.length > 0 && (
                        <button
                          type="button"
                          className="cc-tool-btn"
                          style={{ padding: '2px 7px', fontSize: 11 }}
                          onClick={() => setActiveTab('artifacts')}
                        >
                          <FileText size={11} />
                          <span>{tr('看产出', 'Artifacts')} ({stageArtifacts.length})</span>
                        </button>
                      )}
                      {run?.status === 'completed' && (
                        <button
                          type="button"
                          className="cc-tool-btn"
                          style={{ padding: '2px 7px', fontSize: 11 }}
                          onClick={() => void onExportMarkdown()}
                        >
                          <Download size={11} />
                          <span>{tr('导出报告', 'Export')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {activeRunNodes.length > 0 && (
                    <div className="cc-rp-nodes">
                      {activeRunNodes.map(({ node, state }) => {
                        const live = state.status === 'running' || state.status === 'queued';
                        const member = state.activity?.memberName ?? state.providerUsed;
                        return (
                          <button
                            key={node.id}
                            type="button"
                            className={`cc-rp-node-chip status-${state.status}`}
                            title={`点击查看「${node.title}」完整实时日志`}
                            onClick={() => setSelectedNodeId(node.id)}
                          >
                            {state.status === 'running' ? (
                              MODEL_NODE_KINDS.has(node.kind) ? <ThinkingOrb size={19} /> : <Loader2 size={11} className="spin" />
                            ) : state.status === 'queued' ? (
                              <Loader2 size={11} />
                            ) : state.status === 'waiting_approval' ? (
                              <Hand size={11} />
                            ) : (
                              <AlertCircle size={11} />
                            )}
                            <span className="cc-rp-node-title">{node.title}</span>
                            {member && <span className="cc-rp-node-model">{member}</span>}
                            {live ? <WorkflowNodeLive state={state} now={nowTick} /> : (
                              <span className="cc-rp-node-log">
                                {state.status === 'failed' ? state.error || tr('执行失败', 'Failed') :
                                  tr('等待审批', 'Awaiting approval')}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {importDraft && onImportWorkflow && (
              <WorkflowImportModal
                members={providers.map((p) => ({ id: p.id, shortName: p.shortName, name: p.name }))}
                initialText={importDraft.text}
                initialFileName={importDraft.fileName}
                onImport={onImportWorkflow}
                onClose={() => setImportDraft(null)}
              />
            )}

            <ZoomNodeContext.Provider value={camera.zoomNode}>
              <ReactFlow
                selectionOnDrag={boxMode}
                panOnDrag={boxMode ? [1, 2] : true}
                selectionMode={SelectionMode.Partial}
                selectionKeyCode={handMode ? null : 'Shift'}
                multiSelectionKeyCode={handMode ? null : ['Control', 'Meta']}
                onSelectionStart={() => setSelectedNodeId(null)}
                nodesFocusable={!handMode}
                edgesFocusable={!handMode}
                elementsSelectable={!handMode}
                nodesConnectable={!handMode}
                nodesDraggable={!handMode}
                nodes={trace.nodes}
                onNodeMouseEnter={trace.enter}
                onNodeMouseLeave={trace.clear}
                edges={trace.edges}
                nodeTypes={nodeTypes}
                edgeTypes={runEdgeTypes}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onEdgeClick={openEdgeMenu}
                onEdgeContextMenu={openEdgeMenu}
                onNodeContextMenu={(event, node) => {
                  if (handMode || (event.target as HTMLElement).closest('input, textarea, select')) return;
                  event.preventDefault();
                  event.stopPropagation();
                  openMenu(node.id, event.currentTarget as HTMLElement, event.clientX || event.clientY
                    ? { x: event.clientX, y: event.clientY } : undefined);
                }}
                onNodeDragStart={handleNodeDragStart}
                onNodeDrag={handleNodeDrag}
                onNodeDragStop={handleNodeDragStop}
                onConnectStart={() => setLinkNotice('')}
                onClickConnectStart={() => setLinkNotice('')}
                connectionRadius={26}
                onConnect={handleConnect}
                onDelete={handleDelete}
                onPaneClick={() => {
                  setSelectedNodeId(null);
                  setShowNodePalette(false);
                  setShowMoreTools(false);
                }}
                deleteKeyCode={handMode || nodeMenu ? null : ['Backspace', 'Delete']}
                nodeDragThreshold={3}
                onMoveStart={(event) => { trace.clear(); setNodeMenu(null); if (event) camera.manual(); }}
                elevateNodesOnSelect
                elevateEdgesOnSelect
                connectionLineStyle={{
                  stroke: theme === 'dark' ? '#99c5ff' : '#326bb5',
                  strokeWidth: 2,
                  strokeDasharray: '6 4',
                }}
                minZoom={0.08}
                maxZoom={2.0}
                proOptions={{ hideAttribution: true }}
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={CANVAS_SNAP}
                  size={1.25}
                  color={theme === 'dark' ? '#2c2c30' : '#d2d2d7'}
                />
                {isFullscreen && (
                  <CanvasMiniMap dark={theme === 'dark'} focusNode={camera.zoomNode} manual={camera.manual}
                    label={tr('小地图 · 点节点查看，点空白处平移，拖动或滚轮缩放', 'Minimap · Click a node to focus, click background to center, drag to pan or scroll to zoom')}/>
                )}
                {guides.length > 0 && <ViewportPortal>
                  <svg className="cc-alignment" aria-hidden="true">
                    {guides.map(({ axis, at, start, end }) => (
                      <line key={axis} vectorEffect="non-scaling-stroke"
                        x1={axis === 'x' ? at : start} x2={axis === 'x' ? at : end}
                        y1={axis === 'y' ? at : start} y2={axis === 'y' ? at : end} />
                    ))}
                  </svg>
                </ViewportPortal>}
              </ReactFlow>
              {linkNotice && <div className="cc-link-notice" role="status">{linkNotice}</div>}
            </ZoomNodeContext.Provider>

            {menuTarget && nodeMenu && (
              <div ref={nodeMenuRef} tabIndex={-1} role="menu" aria-label={menuTitle} className="cc-context"
                onContextMenu={e => e.preventDefault()}
                onKeyDown={e => {
                  e.stopPropagation();
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setNodeMenu(null);
                    nodeMenu.trigger.focus({ preventScroll: true });
                    return;
                  }
                  if (e.key === 'Tab') { setNodeMenu(null); return; }
                  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
                  e.preventDefault();
                  const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
                  if (!items.length) return;
                  const i = items.indexOf(document.activeElement as HTMLButtonElement);
                  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
                    : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                  items[next]?.focus();
                }}>
                <strong title={menuTitle}>{menuTitle}</strong>
                {menuEdge && edgeDest ? <>
                  {unsavedText && <small>{tr('请先保存节点修改', 'Save your edits first')}</small>}
                  {(['llm', 'human_gate'] as const).map(kind =>
                    <button key={kind} role="menuitem" disabled={!!unsavedText} onClick={() => {
                      setNodeMenu(null);
                      clearSelection();
                      void addNodeToCanvas(kind, 'child', menuEdge.source, menuEdge);
                    }}>
                      <Plus size={15}/>{kind === 'llm' ? tr('插入 AI 节点', 'Insert AI node') : tr('插入人工审批', 'Insert approval')}
                    </button>)}
                  {menuTarget.kind === 'condition' && <>
                    <div role="separator"/>
                    {(['true', 'false'] as const).map(branch =>
                      <button key={branch} role="menuitem" disabled={menuEdge.sourceHandle === branch}
                        onClick={() => switchBranch(menuEdge, branch)}>
                        {menuEdge.sourceHandle === branch ? <CheckCircle2 size={15}/> : <GitBranch size={15}/>}
                        {branch === 'true' ? tr('满足', 'True') : tr('不满足', 'False')}
                      </button>)}
                  </>}
                  <div role="separator"/>
                  <button role="menuitem" className="cc-context-remove" onClick={() => {
                    setNodeMenu(null);
                    void handleRemoveDependency(menuEdge.target, menuEdge.source);
                  }}><Unlink size={15}/>{tr('断开连线', 'Disconnect')}</button>
                </> : <>
                {unsavedText && <small>{tr('请先保存节点修改', 'Save your edits first')}</small>}
                <button role="menuitem" disabled={!!unsavedText && menuTarget.id !== selectedNodeId}
                  onClick={() => {
                    setNodeMenu(null);
                    if (batch) clearSelection();
                    handleSelectNode(menuTarget.id);
                  }}><FileText size={15}/>{tr('节点详情', 'Node details')}</button>
                <button role="menuitem" disabled={!!unsavedText}
                  onClick={() => {
                    setNodeMenu(null);
                    if (batch) clearSelection();
                    handleQuickAddChild(menuTarget.id);
                  }}><Plus size={15}/>{tr('添加下游 AI 节点', 'Add downstream AI node')}</button>
                {menuTarget.kind !== 'human_input' && <>
                  <button role="menuitem" disabled={!!unsavedText}
                    onClick={() => { setNodeMenu(null); duplicateNodes([menuTarget.id]); }}>
                    <Copy size={15}/>{tr('复制节点', 'Duplicate node')}</button>
                  <button role="menuitem" onClick={() => { setNodeMenu(null); handleQuickToggleEnabled(menuTarget.id); }}>
                    <SkipForward size={15}/>{menuTarget.enabled === false ? tr('启用节点', 'Enable node') : tr('停用节点', 'Disable node')}</button>
                  <div role="separator" />
                  <button role="menuitem" className="cc-context-remove" disabled={!!unsavedText && selectedNodeId === menuTarget.id}
                    onClick={() => { setNodeMenu(null); handleQuickDeleteNode(menuTarget.id); }}>
                    <Trash2 size={15}/>{tr('删除节点', 'Delete node')}</button>
                </>}
                </>}
              </div>
            )}

            {/* Apple Freeform Bottom-Left Liquid Glass Zoom Pill */}
            <div className="cc-zoom-pill" role="group" aria-label={tr('画布操作', 'Canvas controls')}>
              <button type="button" className="cc-zoom-btn cc-history-btn" disabled={!canUndo}
                title={tr('撤销 (Ctrl/⌘ Z)', 'Undo (Ctrl/⌘ Z)')} aria-label={tr('撤销', 'Undo')}
                aria-keyshortcuts="Control+z Meta+z" onClick={() => onHistory('undo')}>
                <Undo2 size={15} />
              </button>
              <button type="button" className="cc-zoom-btn cc-history-btn" disabled={!canRedo}
                title={tr('重做 (Ctrl/⌘ Shift Z)', 'Redo (Ctrl/⌘ Shift Z)')} aria-label={tr('重做', 'Redo')}
                aria-keyshortcuts="Control+Shift+z Meta+Shift+z Control+y" onClick={() => onHistory('redo')}>
                <Redo2 size={15} />
              </button>
              <span className="cc-dock-sep" aria-hidden="true" />
              <button
                type="button"
                className="cc-zoom-btn"
                aria-pressed={handMode}
                title={handMode ? tr('退出平移（Esc）', 'Exit pan mode (Esc)') : tr('平移画布', 'Pan canvas')}
                onClick={() => { clearSelection(); setHandMode(v => !v); }}
              >
                <Hand size={14} />
              </button>
              <button type="button" className="cc-zoom-btn" aria-pressed={boxMode}
                aria-label={tr('框选', 'Box select')} title={tr('Shift 拖动框选 · Alt 拖动不吸附', 'Shift + drag to select · Alt + drag for free placement')}
                onClick={() => { setHandMode(false); setSelectedNodeId(null); setBoxMode(v => !v); }}>
                <SquareDashed size={14} />
              </button>
              <span className="cc-dock-sep" aria-hidden="true" />
              <button type="button" className="cc-zoom-btn"
                title={tr('缩小画布', 'Zoom out')}
                onClick={() => { camera.zoomBy(1 / 1.2, selectedNodeId); }}
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                className="cc-zoom-pct"
                title={tr('恢复到 100%', 'Reset to 100%')}
                onClick={() => { camera.zoomBy(null, selectedNodeId); }}
              >
                <ZoomPercent />
              </button>
              <button
                type="button"
                className="cc-zoom-btn"
                title={tr('放大画布', 'Zoom in')}
                onClick={() => { camera.zoomBy(1.2, selectedNodeId); }}
              >
                <Plus size={13} />
              </button>
              <span className="cc-dock-sep" aria-hidden="true" />
              <NodeFinder key={workflow.id} nodes={workflow.nodes} jump={camera.zoomNode}/>
              <button
                type="button"
                className="cc-zoom-btn cc-view-btn"
                title={tr('定位当前节点', 'Center current node')}
                onClick={() => camera.show('focus')}
              >
                <LocateFixed size={14} />{tr('定位', 'Focus')}
              </button>
              <button
                type="button"
                className="cc-zoom-btn cc-view-btn"
                title={tr('居中适配全部节点', 'Fit all nodes to view')}
                onClick={() => camera.show('all')}
              >
                <Scan size={13} />{tr('全图', 'Fit')}
              </button>
            </div>

            {/* Apple Freeform Floating Liquid Glass Node Palette (sibling of dock for true backdrop blur) */}
            {showNodePalette && (
              <div
                ref={paletteRef}
                className="cc-node-palette cc-dock-popover-up"
                onClick={(e) => e.stopPropagation()}
              >
                {NODE_PALETTE_GROUPS.map((grp) => (
                  <div key={grp.title} className="cc-palette-group">
                    <div className="cc-palette-group-title">{isEn ? grp.titleEn : grp.title}</div>
                    <div className="cc-palette-grid">
                      {grp.items.map((item) => {
                        const meta = KIND_META[item.kind];
                        return (
                          <button
                            key={`${item.kind}_${item.mode}`}
                            type="button"
                            className="cc-palette-item"
                            onClick={() => void addNodeToCanvas(item.kind, item.mode)}
                          >
                            <span
                              className="cc-palette-ico"
                              style={{
                                color: meta.color,
                                background: `${meta.color}18`,
                              }}
                            >
                              {renderKindIcon(item.kind, 13)}
                            </span>
                            <div className="cc-palette-text">
                              <div className="cc-palette-name">{isEn ? item.labelEn : item.label}</div>
                              <div className="cc-palette-desc">{isEn ? item.descEn : item.desc}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Apple Freeform Floating "More Tools" Popover */}
            {showMoreTools && (
              <div
                ref={moreRef}
                className="cc-more-popover cc-dock-popover-up"
                role="menu"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="cc-more-section-title">{tr('模型与并发', 'Models & Concurrency')}</div>
                <button
                  type="button"
                  className="cc-more-item"
                  onClick={() => {
                    setShowMoreTools(false);
                    void handleTierModels();
                  }}
                >
                  <Layers size={13} />
                  <span>{tr('按难度分档 (Opus/Sonnet/Haiku)', 'Tier Claude Models')}</span>
                </button>
                <label className="cc-more-item cc-more-select-row">
                  <GitBranch size={13} />
                  <span>{tr('同时运行上限', 'Max Parallel')}</span>
                  <select
                    value={String(workflow.maxParallelModels || 0)}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      void onSaveWorkflow(
                        { ...workflowRef.current, maxParallelModels: n > 0 ? n : undefined },
                        n > 0
                          ? tr(`同时最多运行 ${n} 个模型节点`, `Up to ${n} model nodes at once`)
                          : tr('不限制同时运行的模型节点数', 'No limit on parallel model nodes'),
                      );
                    }}
                  >
                    <option value="0">{tr('不限', 'No limit')}</option>
                    {[1, 2, 3, 4, 6, 8].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="cc-more-divider" />
                <div className="cc-more-section-title">{tr('模板与帮助', 'Template & Guide')}</div>

                <button
                  type="button"
                  className="cc-more-item"
                  onClick={() => {
                    setShowMoreTools(false);
                    void onSaveAsTemplate(`${workflow.name}${tr(' 副本', ' Copy')}`, workflow.description || '');
                  }}
                >
                  <Copy size={13} />
                  <span>{tr('复制为可编辑副本', 'Duplicate Template')}</span>
                </button>
                <button
                  type="button"
                  className="cc-more-item"
                  onClick={() => {
                    setShowMoreTools(false);
                    const blob = new Blob([JSON.stringify(workflow, null, 2)], {
                      type: 'application/json;charset=utf-8',
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${workflow.id || 'workflow'}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  <Download size={13} />
                  <span>{tr('导出模板 JSON', 'Export JSON')}</span>
                </button>
                <button
                  type="button"
                  className="cc-more-item"
                  disabled={!onImportWorkflow}
                  onClick={() => {
                    setShowMoreTools(false);
                    setImportDraft({ text: '', fileName: '' });
                  }}
                >
                  <Upload size={13} />
                  <span>{tr('导入模板 JSON', 'Import JSON')}</span>
                </button>
                <button
                  type="button"
                  className={`cc-more-item ${showUsageGuide ? 'active' : ''}`}
                  onClick={() => {
                    setShowMoreTools(false);
                    setShowUsageGuide((v) => !v);
                  }}
                >
                  <HelpCircle size={13} />
                  <span>{tr('连线与协作规则指南', 'Canvas Wiring Guide')}</span>
                </button>
              </div>
            )}

            {/* Apple Freeform Bottom-Center Floating Liquid Glass Authoring Dock (Decluttered) */}
            <div ref={dockRef} className="cc-freeform-dock" role="toolbar" aria-label={tr('画布工具栏', 'Canvas Toolbar')}>
              {batch ? <>
                <span className="cc-picked" role="status">{picked.length
                  ? tr(`已选 ${picked.length}`, `${picked.length} selected`)
                  : tr('在空白处拖动框选', 'Drag on empty space to select')}</span>
                {editable.length > 0 && <>
                  <button className="cc-dock-btn is-accent" title={tr('复制所选节点，起点除外 (Ctrl/⌘ D)', 'Duplicate except start (Ctrl/⌘ D)')}
                    onClick={() => duplicateNodes(editable.map(n => n.id))}><Copy size={13}/>{tr('复制', 'Duplicate')}</button>
                  {editable.some(n => n.data.config.enabled === false) &&
                    <button className="cc-dock-btn" onClick={() => toggleBatch(true)}>{tr('启用', 'Enable')}</button>}
                  {editable.some(n => n.data.config.enabled !== false) &&
                    <button className="cc-dock-btn" onClick={() => toggleBatch(false)}>{tr('停用', 'Disable')}</button>}
                </>}
                <button className="cc-dock-btn is-icon" onClick={clearSelection} title={tr('取消选择 (Esc)', 'Clear selection (Esc)')}><X size={15}/></button>
              </> : <>
              <button
                type="button"
                className={`cc-dock-btn is-accent ${showNodePalette ? 'active' : ''}`}
                onClick={() => {
                  setShowMoreTools(false);
                  setShowNodePalette((v) => !v);
                }}
                title={tr('打开节点库（AI 协作 / 并行 / 条件分支 / 文件与工具）', 'Open node library (AI / Parallel / Branch / Tools)')}
              >
                <Plus size={13} className="cc-dock-plus-ico" />
                <span>{tr('添加节点', 'Add Node')}</span>
              </button>

              <span className="cc-dock-sep" aria-hidden="true" />

              <button
                type="button"
                className="cc-dock-btn"
                onClick={() => void handleAutoLayout()}
                title={tr('按上下游依赖自动平滑排版', 'Auto-arrange nodes smoothly')}
              >
                <LayoutGrid size={13} />
                <span>{tr('排布', 'Layout')}</span>
              </button>

              {onAutoAssignModels && (
                <button
                  type="button"
                  className="cc-dock-btn"
                  onClick={() => void onAutoAssignModels()}
                  title={tr('一键把当前在线成员分配到各 AI 节点', 'Auto-assign online members')}
                >
                  <Sparkles size={13} />
                  <span>{tr('分配', 'Assign')}</span>
                </button>
              )}

              {onGenerateWorkflow && (
                <button
                  type="button"
                  className={`cc-dock-btn ${showAiBar ? 'active' : ''}`}
                  onClick={() => setShowAiBar((v) => !v)}
                  title={tr('一句话让 AI 生成或修改当前工作流', 'Generate or edit workflow with AI')}
                >
                  <Sparkles size={13} />
                  <span>{tr('AI 生成', 'AI')}</span>
                </button>
              )}

              <span className="cc-dock-sep" aria-hidden="true" />

              <button
                type="button"
                className={`cc-dock-btn ${showPreflight ? 'active' : ''} ${preflight && preflight.level !== 'ok' ? `has-${preflight.level}` : ''}`}
                title={tr('运行前免费检查：成员连通性与节点配置', 'Pre-run check (free)')}
                disabled={preflightBusy !== null}
                onClick={() => (showPreflight ? onClosePreflight() : onPreflight(false))}
              >
                <Stethoscope size={13} />
                <span>{tr('检查', 'Check')}</span>
              </button>

              <button
                type="button"
                className={`cc-dock-btn is-icon ${showMoreTools ? 'active' : ''}`}
                title={tr('更多工具：按难度分档、并发上限、复制、导入导出、用法指南', 'More tools: tiering, concurrency, import/export, guide')}
                aria-expanded={showMoreTools}
                onClick={() => {
                  setShowNodePalette(false);
                  setShowMoreTools((v) => !v);
                }}
              >
                <MoreHorizontal size={14} />
              </button>
              </>}
            </div>

            {/* Floating Node Inspector Card */}
            {selectedNode && !batch && (
              <aside className="cc-inspector" ref={inspectorRef} tabIndex={-1}
                data-view={readingOutput ? 'output' : editingNode ? 'settings' : 'overview'} key={selectedNode.id} aria-label={tr('节点详情', 'Node details')}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing) return;
                  if (editingNode && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !e.shiftKey && !e.altKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!e.repeat) void handleSaveInspector();
                    return;
                  }
                  if (e.key !== 'Escape') return;
                  e.stopPropagation();
                  if (editingNode || readingOutput) {
                    e.currentTarget.querySelector<HTMLButtonElement>('.cc-inspector-switch button')?.focus();
                    setInspectorTab('overview');
                  }
                  else setSelectedNodeId(null);
                }}>
                <div className="cc-inspector-head">
                  {renderKindIcon(selectedNode.kind, 17)}
                  <strong className="cc-inspector-title" title={selectedNode.title}>{selectedNode.title}</strong>
                  {selectedNode.kind !== 'human_input' && <button type="button" className="mini-icon-btn"
                    disabled={!!unsavedText} title={unsavedText ? tr('请先保存修改', 'Save changes first') : tr('复制节点 (Ctrl/⌘ D)', 'Duplicate node (Ctrl/⌘ D)')}
                    onClick={() => duplicateNodes([selectedNode.id])}><Copy size={15}/></button>}
                  <button type="button" className="mini-icon-btn" onClick={() => setSelectedNodeId(null)}
                    title={tr('收起属性面板', 'Close inspector')}><X size={16} /></button>
                </div>
                <div className="cc-inspector-switch">
                  <button type="button" aria-pressed={!editingNode && !readingOutput} onClick={() => setInspectorTab('overview')}>
                    {tr('概览', 'Overview')}
                  </button>
                  {hasOutput && <button type="button" aria-pressed={readingOutput} onClick={() => setInspectorTab('output')}>
                    {tr('产出', 'Output')}
                  </button>}
                  <button type="button" aria-pressed={editingNode} onClick={() => setInspectorTab('settings')}>
                    {tr('节点配置', 'Settings')}
                    {unsavedText && <span className="cc-draft-dot" title={tr('有未保存的修改', 'Unsaved changes')}>●</span>}
                  </button>
                </div>
                <div className="cc-inspector-body" key={inspectorTab}>
                  {readingOutput ? <div className="cc-output-reader">
                    <MarkdownView content={selectedNodeState?.output || ''} />
                  </div> : !editingNode ? <>
                    <div className={`cc-summary-state status-${selectedNodeState?.status || 'idle'}`}>
                      <strong>{selectedNode.enabled === false ? tr('已停用', 'Disabled') : ({
                        idle: routes.next.has(selectedNode.id) ? tr('下一步', 'Next') : tr('待命', 'Idle'),
                        queued: tr('排队中', 'Queued'),
                        running: tr('运行中', 'Running'),
                        completed: tr('已完成', 'Completed'),
                        waiting_approval: tr('等待人工拍板', 'Awaiting approval'),
                        failed: tr('执行失败', 'Failed'),
                        skipped: tr('已跳过', 'Skipped'),
                      })[selectedNodeState?.status || 'idle']}</strong>
                      {selectedNodeState?.status === 'running' && selectedNodeState.startedAt
                        ? <span>{Math.max(0, Math.floor((nowTick - Date.parse(selectedNodeState.startedAt)) / 1000))}s</span>
                        : selectedNodeState?.durationMs !== undefined && <span>{(selectedNodeState.durationMs / 1000).toFixed(1)}s</span>}
                    </div>
                    {selectedNode.subtitle && <p className="cc-summary-desc">{selectedNode.subtitle}</p>}
                    {selectedNodeState?.error && <div className="cc-inspector-live-err">{selectedNodeState.error}</div>}
                    {selectedNodeState?.output?.trim() && <section className="cc-summary-section">
                      <h4 className="cc-preview-heading">{tr('产出预览', 'Output preview')}
                        <button type="button" onClick={() => setInspectorTab('output')}>{tr('展开阅读', 'Read more')}</button>
                      </h4>
                      <p className="cc-output-excerpt">{inspectorExcerpt(selectedNodeState.output)}</p>
                    </section>}
                    <section className="cc-summary-section">
                      <h4>{tr('节点信息', 'Node information')}</h4>
                      <dl>
                        <dt>{tr('类型', 'Type')}</dt>
                        <dd>{isEn ? KIND_META[selectedNode.kind]?.labelEn : KIND_META[selectedNode.kind]?.label}</dd>
                        {MODEL_NODE_KINDS.has(selectedNode.kind) && <>
                          <dt>{selectedNodeState?.providerUsed ? tr('实际使用', 'Used') : tr('执行模型', 'Model')}</dt>
                          <dd>{selectedNodeState?.providerUsed || providers.find(p => p.id === selectedNode.providerId)?.shortName || selectedNode.providerId || tr('自动选择', 'Automatic')}</dd>
                        </>}
                        {(['target', 'source'] as const).map(side => {
                          const related = routes.edges.filter(e => e[side] === selectedNode.id)
                            .map(e => side === 'source' ? e.target : e.source);
                          if (!related.length) return null;
                          return <React.Fragment key={side}>
                            <dt>{side === 'source' ? tr('下游', 'Downstream') : tr('上游', 'Upstream')}</dt>
                            <dd>{related.map(id => workflow.nodes.find(n => n.id === id)?.title || id).join(isEn ? ', ' : '、')}</dd>
                          </React.Fragment>;
                        })}
                      </dl>
                    </section>
                    {!!selectedNodeState?.logs.length && (
                      <details className="cc-summary-section" open={selectedNodeState.status === 'running' || selectedNodeState.status === 'failed'}>
                        <summary>{tr('执行日志', 'Execution log')} ({selectedNodeState.logs.length})</summary>
                        <pre className="cc-inspector-live-logs">{selectedNodeState.logs.join('\n')}</pre>
                      </details>
                    )}

                  {run && selectedNodeState?.worktree && (
                    <WorktreePanel
                      wt={selectedNodeState.worktree}
                      loadDiff={() => api.getNodeWorktreeDiff(run.id, selectedNode.id)}
                      resolveAction={(action) => api.resolveNodeWorktree(run.id, selectedNode.id, action)}
                    />
                  )}

                  </> : <>
                  <p className="cc-edit-note">{tr('模型和选项自动保存。切换节点会保留文字草稿，离开画布前请保存。', 'Models and options auto-save. Text drafts survive node switches. Save before leaving the canvas.')}</p>
                  <div className="cc-field">
                    <label htmlFor="cc-edit-title">{tr('节点标题', 'Node Title')}</label>
                    <input
                      className="input"
                      style={{ padding: '6px 9px', fontSize: 12.5 }}
                      id="cc-edit-title"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                    />
                  </div>

                  <div className="cc-field">
                    <label htmlFor="cc-edit-description">{tr('职责说明', 'Description')}</label>
                    <textarea rows={2} id="cc-edit-description"
                      className="input"
                      style={{ padding: '6px 9px', fontSize: 12 }}
                      value={draftSubtitle}
                      onChange={(e) => setDraftSubtitle(e.target.value)}
                    />
                  </div>

                  {selectedNode.kind !== 'human_input' && (
                    <div className="grid-2" style={{ marginBottom: 10 }}>
                      <div className="cc-field" style={{ marginBottom: 0 }}>
                        <label htmlFor="cc-edit-kind">{tr('节点类型', 'Node Type')}</label>
                        <select id="cc-edit-kind"
                          className="select"
                          style={{ padding: '5px 8px', fontSize: 12 }}
                          value={selectedNode.kind}
                          onChange={(e) => {
                            const nextKind = e.target.value as NodeKind;
                            void onSaveNode({
                              ...selectedNode,
                              kind: nextKind,
                              providerId: MODEL_NODE_KINDS.has(nextKind)
                                ? MODEL_NODE_KINDS.has(selectedNode.kind)
                                  ? selectedNode.providerId
                                  : ''
                                : nextKind === 'human_gate'
                                  ? 'human'
                                  : nextKind === 'shell'
                                    ? 'shell'
                                    : 'system',
                            });
                          }}
                        >
                          <option value="llm">{tr('AI 模型节点', 'AI Model Node')}</option>
                          <option value="consensus">{tr('汇总与投票', 'Merge & Judge')}</option>
                          <option value="debate">{tr('双模型辩论', 'Dual-Model Debate')}</option>
                          <option value="review_loop">{tr('审查修复循环', 'Review & Fix Loop')}</option>
                          <option value="condition">{tr('条件分支 IF/ELSE', 'Condition IF/ELSE')}</option>
                          <option value="human_gate">{tr('人工拍板关', 'Human Approval Gate')}</option>
                          <option value="delay">{tr('延时等待', 'Delay')}</option>
                          <option value="file_read">{tr('读取工作区文件', 'Read File')}</option>
                          <option value="file_write">{tr('写入本地文件', 'Write File')}</option>
                          <option value="shell">{tr('Shell 命令', 'Shell Command')}</option>
                          <option value="http">{tr('HTTP / Webhook', 'HTTP / Webhook')}</option>
                        </select>
                      </div>

                      {MODEL_NODE_KINDS.has(selectedNode.kind) && (
                        <div className="cc-field" style={{ marginBottom: 0 }}>
                          <label htmlFor="cc-edit-provider">
                            {selectedNode.kind === 'debate'
                              ? tr('正方模型', 'Side A Model')
                              : selectedNode.kind === 'review_loop'
                                ? tr('审查模型', 'Reviewer Model')
                                : tr('执行模型', 'Model')}
                          </label>
                          <select
                            className="select"
                            style={{ padding: '5px 8px', fontSize: 12 }}
                            id="cc-edit-provider"
                            value={selectedNode.providerId || ''}
                            onChange={(e) =>
                              void onSaveNode({ ...selectedNode, providerId: e.target.value })
                            }
                          >
                            <option value="">{tr('自动选择在线模型', 'Auto Select Online')}</option>
                            {providers.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.shortName}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Which model of the member's subscription this node uses */}
                  {selectedNode.kind === 'llm' &&
                    (() => {
                      const member = providers.find((p) => p.id === selectedNode.providerId);
                      const suggestions = modelSuggestionsFor(member);
                      const listId = `cc-models-${selectedNode.id}`;
                      return (
                        <>
                          <datalist id={listId}>
                            {suggestions.map((m) => (
                              <option key={m} value={m} />
                            ))}
                          </datalist>
                          <div className="grid-2" style={{ marginBottom: 10 }}>
                            <div className="cc-field" style={{ marginBottom: 0 }}>
                              <label htmlFor="cc-edit-model" title={tr('同一个成员（同一份订阅）里用哪个模型；留空用成员默认', 'Model within the member’s subscription; empty = member default')}>
                                {tr('本节点模型', 'Node Model')}
                              </label>
                              <input
                                className="input"
                                id="cc-edit-model" list={listId}
                                style={{ padding: '5px 8px', fontSize: 12 }}
                                placeholder={member?.model || tr('成员默认', 'member default')}
                                defaultValue={selectedNode.model || ''}
                                key={`m-${selectedNode.id}-${selectedNode.model || ''}`}
                                onBlur={(e) => {
                                  const v = e.target.value.trim() || undefined;
                                  if (v !== selectedNode.model) void onSaveNode({ ...selectedNode, model: v });
                                }}
                              />
                            </div>
                            <div className="cc-field" style={{ marginBottom: 0 }}>
                              <label htmlFor="cc-edit-effort">{tr('思考强度', 'Effort')}</label>
                              <select
                                className="select"
                                style={{ padding: '5px 8px', fontSize: 12 }}
                                id="cc-edit-effort"
                                value={selectedNode.effort || 'default'}
                                onChange={(e) =>
                                  void onSaveNode({
                                    ...selectedNode,
                                    effort: e.target.value === 'default' ? undefined : (e.target.value as WorkflowNodeConfig['effort']),
                                  })
                                }
                              >
                                <option value="default">{tr('成员默认', 'Member default')}</option>
                                <option value="low">low</option>
                                <option value="medium">medium</option>
                                <option value="high">high</option>
                                <option value="xhigh">xhigh</option>
                                <option value="max">max</option>
                              </select>
                            </div>
                          </div>
                        </>
                      );
                    })()}

                  {/* Debate / Review Loop partner model & rounds */}
                  {(selectedNode.kind === 'review_loop' || selectedNode.kind === 'debate') && (
                    <div className="grid-2" style={{ marginBottom: 10 }}>
                      <div className="cc-field" style={{ marginBottom: 0 }}>
                        <label>{selectedNode.kind === 'debate' ? tr('反方模型', 'Side B Model') : tr('修复模型', 'Fixer Model')}</label>
                        <select
                          className="select"
                          style={{ padding: '5px 8px', fontSize: 12 }}
                          value={selectedNode.fixProviderId || ''}
                          onChange={(e) =>
                            void onSaveNode({ ...selectedNode, fixProviderId: e.target.value })
                          }
                        >
                          <option value="">{tr('自动选择', 'Auto')}</option>
                          {providers.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.shortName}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="cc-field" style={{ marginBottom: 0 }}>
                        <label>{tr('最大轮次', 'Max Rounds')}</label>
                        <input
                          type="number"
                          min={1}
                          max={selectedNode.kind === 'debate' ? 4 : 6}
                          className="input"
                          style={{ padding: '5px 8px', fontSize: 12 }}
                          value={selectedNode.maxRounds ?? 2}
                          onChange={(e) =>
                            void onSaveNode({
                              ...selectedNode,
                              maxRounds: Math.max(1, Math.min(6, Number(e.target.value) || 2)),
                            })
                          }
                        />
                      </div>
                    </div>
                  )}

                  {/* Condition node rules */}
                  {selectedNode.kind === 'condition' && (
                    <>
                      <div className="grid-2" style={{ marginBottom: 10 }}>
                        <div className="cc-field" style={{ marginBottom: 0 }}>
                          <label>判断方式</label>
                          <select
                            className="select"
                            style={{ padding: '5px 8px', fontSize: 12 }}
                            value={selectedNode.conditionMode || 'contains'}
                            onChange={(e) =>
                              void onSaveNode({
                                ...selectedNode,
                                conditionMode: e.target.value as 'contains' | 'not_contains' | 'regex',
                              })
                            }
                          >
                            <option value="contains">上游包含关键词</option>
                            <option value="not_contains">上游不包含关键词</option>
                            <option value="regex">正则表达式匹配</option>
                          </select>
                        </div>
                        <div className="cc-field" style={{ marginBottom: 0 }}>
                          <label>匹配词 / 正则</label>
                          <input
                            className="input"
                            style={{ padding: '5px 8px', fontSize: 12 }}
                            value={draftCondPattern}
                            onChange={(e) => setDraftCondPattern(e.target.value)}
                            placeholder="例如 PASS 或通过"
                          />
                        </div>
                      </div>
                      <div className="cc-info-tip">
                        从节点底部<strong>绿色圆点(满足)</strong>与<strong>橙色圆点(不满足)</strong>分别拉线到不同下游，运行时未命中的分支会自动跳过。
                      </div>
                    </>
                  )}

                  {/* Delay node */}
                  {selectedNode.kind === 'delay' && (
                    <div className="cc-field">
                      <label>等待时长（秒，1–300）</label>
                      <input
                        type="number"
                        min={1}
                        max={300}
                        className="input"
                        style={{ padding: '6px 9px', fontSize: 12 }}
                        value={selectedNode.delaySeconds ?? 5}
                        onChange={(e) =>
                          void onSaveNode({
                            ...selectedNode,
                            delaySeconds: Math.max(1, Math.min(300, Number(e.target.value) || 5)),
                          })
                        }
                      />
                    </div>
                  )}

                  {/* File Read node */}
                  {selectedNode.kind === 'file_read' && (
                    <div className="cc-field">
                      <label>读取的工作区相对路径（每行一个）</label>
                      <textarea
                        className="textarea"
                        rows={4}
                        style={{ fontSize: 12, fontFamily: 'monospace' }}
                        value={draftFilePaths}
                        onChange={(e) => setDraftFilePaths(e.target.value)}
                        placeholder={'package.json\nsrc/App.tsx'}
                      />
                    </div>
                  )}

                  {/* File Write node */}
                  {selectedNode.kind === 'file_write' && (
                    <>
                      <div className="cc-field">
                        <label>写入目标路径（相对于当前工作区）</label>
                        <input
                          className="input"
                          style={{ padding: '6px 9px', fontSize: 12, fontFamily: 'monospace' }}
                          value={draftTargetFile}
                          onChange={(e) => setDraftTargetFile(e.target.value)}
                          placeholder="docs/report.md"
                        />
                      </div>
                      <div className="cc-field">
                        <label>写入内容模板（默认上游产出）</label>
                        <textarea
                          className="textarea"
                          rows={4}
                          style={{ fontSize: 12 }}
                          value={draftPrompt} placeholder="{{previousOutput}}"
                          onChange={(e) => setDraftPrompt(e.target.value)}
                        />
                      </div>
                    </>
                  )}

                  {/* HTTP / Webhook node */}
                  {selectedNode.kind === 'http' && (
                    <>
                      <div className="grid-2" style={{ marginBottom: 10 }}>
                        <div className="cc-field" style={{ marginBottom: 0 }}>
                          <label>请求方法</label>
                          <select
                            className="select"
                            style={{ padding: '5px 8px', fontSize: 12 }}
                            value={selectedNode.httpMethod || 'POST'}
                            onChange={(e) =>
                              void onSaveNode({
                                ...selectedNode,
                                httpMethod: e.target.value as 'GET' | 'POST' | 'PUT',
                              })
                            }
                          >
                            <option value="POST">POST</option>
                            <option value="GET">GET</option>
                            <option value="PUT">PUT</option>
                          </select>
                        </div>
                        <div className="cc-field" style={{ marginBottom: 0 }}>
                          <label>URL 地址</label>
                          <input
                            className="input"
                            style={{ padding: '5px 8px', fontSize: 12 }}
                            value={draftHttpUrl}
                            onChange={(e) => setDraftHttpUrl(e.target.value)}
                            placeholder="https://..."
                          />
                        </div>
                      </div>
                      <div className="cc-field">
                        <label>请求头（JSON 或 Key: Value，可选）</label>
                        <textarea
                          className="textarea"
                          rows={2}
                          style={{ fontSize: 11.5, fontFamily: 'monospace' }}
                          value={draftHttpHeaders}
                          onChange={(e) => setDraftHttpHeaders(e.target.value)}
                          placeholder="Authorization: Bearer ..."
                        />
                      </div>
                      {selectedNode.httpMethod !== 'GET' && (
                        <div className="cc-field">
                          <label>请求体（支持 {'{{previousOutput}}'}）</label>
                          <textarea
                            className="textarea"
                            rows={3}
                            style={{ fontSize: 11.5, fontFamily: 'monospace' }}
                            value={draftHttpBody}
                            onChange={(e) => setDraftHttpBody(e.target.value)}
                          />
                        </div>
                      )}
                    </>
                  )}

                  {/* Shell node */}
                  {selectedNode.kind === 'shell' && (
                    <div className="cc-field">
                      <label>Shell 命令</label>
                      <input
                        className="input"
                        style={{ padding: '6px 9px', fontSize: 12, fontFamily: 'monospace' }}
                        value={draftShellCmd}
                        onChange={(e) => setDraftShellCmd(e.target.value)}
                        placeholder="如 npm test 或 {{checkCommand}}"
                      />
                    </div>
                  )}

                  {/* Prompt template for LLM / Consensus / Review Loop */}
                  {(selectedNode.kind === 'llm' ||
                    selectedNode.kind === 'consensus' ||
                    selectedNode.kind === 'review_loop') && (
                    <PromptEditor node={selectedNode} nodes={workflow.nodes} value={draftPrompt}
                      run={run?.workflow?.id === workflow.id ? run : null}
                      providerName={providers.find(p => p.id === selectedNode.providerId)?.shortName}
                      onChange={setDraftPrompt} onSave={handleSaveInspector} dirty={unsavedText} busy={busy} />
                  )}

                  <NodeAdvancedSettings selectedNode={selectedNode} providers={providers}
                    nodes={workflow.nodes} onSaveNode={onSaveNode} handleRemoveDependency={handleRemoveDependency} />
                  </>}
                </div>
                <div className="cc-inspector-foot">
                  {editingNode ? <>
                    {selectedNode.kind !== 'human_input' && (
                      <button type="button" className="btn btn-sm btn-danger" disabled={busy || unsavedText} onClick={() => void handleDeleteSelectedNode()}
                        title={tr('删除该节点', 'Delete node')}><Trash2 size={14} /></button>
                    )}
                    {patch && !busy && <button type="button" className="btn btn-sm"
                      title={tr('仅还原当前节点未保存的文字', 'Reset unsaved text for this node only')}
                      onClick={() => setDrafts(prev => acknowledge(prev, selectedNode.id, patch))}>
                      {tr('还原文字', 'Reset text')}
                    </button>}
                    <button type="button" className="btn btn-ink btn-sm" disabled={!patch || busy}
                      title={tr('保存节点 (Ctrl/⌘ S)', 'Save node (Ctrl/⌘ S)')} aria-keyshortcuts="Control+s Meta+s"
                      onClick={() => void handleSaveInspector()}>
                      <Save size={14} />{busy ? tr('保存中…', 'Saving…') : tr('保存节点', 'Save Node')}
                    </button>
                  </> : <>
                    {run?.requirement && selectedNode.kind !== 'human_input' && (
                      <button type="button" className="btn btn-sm" onClick={() => onRerunFromNode(selectedNode.id)}
                        title={tr('从此节点开始重新执行后续画布', 'Rerun canvas starting from this node')}>
                        <RotateCcw size={13} />{tr('重跑', 'Rerun')}
                      </button>
                    )}
                    {isWaitingApproval && selectedNodeState?.status === 'waiting_approval' ? (
                      <button type="button" className="btn btn-ink btn-sm" onClick={onOpenApproval}>
                        <Hand size={14} />{tr('查看审批', 'Review')}
                      </button>
                    ) : selectedNodeState?.output?.trim() ? (
                      <button type="button" className="btn btn-ink btn-sm" onClick={() => handleOpenArtifact(selectedNode.id)}>
                        <FileText size={14} />{readingOutput ? tr('在产出页打开', 'Open in outputs') : tr('查看完整产出', 'View output')}
                      </button>
                    ) : (
                      <button type="button" className="btn btn-ink btn-sm" onClick={() => setInspectorTab('settings')}>
                        {tr('编辑节点', 'Edit node')}
                      </button>
                    )}
                  </>}
                </div>
              </aside>
            )}
          </div>
        </div>
      )}

      {/* ===== VIEW 2: CLAUDE ARTIFACTS-STYLE LIVE STAGE OUTPUT PREVIEW ===== */}
      {effectiveTab === 'artifacts' && (
        <div className="cc-artifacts-wrap">
          {stageArtifacts.length === 0 ? (
            <div className="cc-artifacts-empty">
              <FileText size={28} style={{ opacity: 0.45 }} />
              <div style={{ fontWeight: 650, fontSize: 14 }}>{tr('暂无阶段产出', 'No Stage Artifacts Yet')}</div>
              <p>
                {isSimpleMode
                  ? tr(
                      '输入任务并点击「开始运行」后，每一步的结果与汇总报告都会实时呈现在这里。',
                      'Enter a task and click Run — outputs and summaries from every step will appear live here.',
                    )
                  : tr(
                      '在左侧输入需求并点击「运行此画布」后，每个节点的方案、接口定稿、条件判断、文件写入和审查报告都会实时呈现在这里。',
                      'Enter a task and click "Run Canvas" — outputs, decisions, file writes, and review reports from every stage will appear live here.',
                    )}
              </p>
              <button
                type="button"
                className="btn btn-ink btn-sm"
                onClick={() => setActiveTab(isSimpleMode ? 'steps' : 'canvas')}
              >
                {isSimpleMode ? tr('返回步骤列表', 'Back to Steps') : tr('返回工作流画布', 'Back to Canvas')}
              </button>
            </div>
          ) : (
            <div className="cc-artifacts-split">
              <div className="cc-artifacts-list">
                <div className="cc-artifacts-list-head">
                  <span>{tr('阶段产出', 'Artifacts')} ({stageArtifacts.length})</span>
                  <button
                    type="button"
                    className="tl-btn"
                    title={tr('导出全部产出为 Markdown', 'Export all artifacts as Markdown')}
                    onClick={() => void onExportMarkdown()}
                  >
                    <Download size={11} />
                  </button>
                </div>
                {stageArtifacts.map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    className={`cc-art-item ${activeArtifact?.id === art.id ? 'active' : ''}`}
                    onClick={() => setSelectedArtifactId(art.id)}
                  >
                    <div className="cc-art-item-title">{art.title}</div>
                    <div className="cc-art-item-meta">
                      {art.author} · {art.content.length} {tr('字', 'chars')}
                    </div>
                  </button>
                ))}
              </div>

              {activeArtifact && (
                <div className="cc-artifact-doc">
                  <div className="cc-artifact-doc-head">
                    <div>
                      <div className="cc-artifact-doc-title">{activeArtifact.title}</div>
                      <div className="cc-artifact-doc-meta">
                        {tr('产出方：', 'Author: ')}{activeArtifact.author}
                        {activeArtifact.durationMs
                          ? ` · ${tr('耗时', 'Time')} ${(activeArtifact.durationMs / 1000).toFixed(1)}s`
                          : ''}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {onArchiveOutputToKnowledge && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            void onArchiveOutputToKnowledge(
                              activeArtifact.title,
                              activeArtifact.content,
                            )
                          }
                        >
                          <BookOpen size={12} />
                          {tr('存为全局资料', 'Save to KB')}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async () => {
                          await navigator.clipboard.writeText(activeArtifact.content);
                          setCopiedArtifact(true);
                          setTimeout(() => setCopiedArtifact(false), 1400);
                        }}
                      >
                        <Copy size={12} />
                        {copiedArtifact ? tr('已复制', 'Copied') : tr('复制', 'Copy')}
                      </button>
                    </div>
                  </div>
                  <div className="cc-artifact-doc-body">
                    <MarkdownView content={activeArtifact.content} />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export const WorkflowTemplateCanvas: React.FC<WorkflowTemplateCanvasProps> = (props) => (
  <ReactFlowProvider>
    <InnerWorkflowCanvas {...props} />
  </ReactFlowProvider>
);
