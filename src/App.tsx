import { RelayTest } from './components/RelayTest';
import { RecordIssue } from './components/IssueLog';
import { desktopBadge, desktopBlock, readDesktopStatus, restoreForSend } from './desktopCheck';
import {agentSource,providerSource,memberLabel,messageSource,type MemberSource} from '../shared/memberSource';
import {isDesktopMember,isClientMember,directDesktopOnly} from '../shared/relayMember';
import { directOnlyId, chatTargets } from './chatTargets';
import { DesktopRecovery, DoubaoDesktopSettings } from './components/DoubaoDesktopSettings';
import { WebMemberSettings } from './components/DoubaoPanel';
import { useWebFeedback } from './components/useWebFeedback';
import { Reply as ReplyIcon } from 'lucide-react';
import { SelectionQuote } from './components/SelectionQuote';
import { isQuote, makeQuote, quoteSource, replaceQuote, quoteDraft, type QuoteDraft } from './messageQuote';
import { BookmarkButton, MessageSearch } from './components/MessageSearch';
import { FeedNavigation } from './components/FeedNavigation';
import { composerAction } from './composerAction';
import { ComposerEnhance } from './components/ComposerEnhance';
import { newHistory, editHistory, moveHistory, type HistoryAction } from './workflowHistory';
import { RunProgress } from './components/RunProgress';
import { replyPhase } from './replyPhase';
import { ThinkingOrb } from './components/RunMotion';
import { changeAppearance } from './skins/changeAppearance';
import './skins/appearance.css';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  AtSign,
  Blocks,
  BookOpen,
  MoreHorizontal,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown, Maximize2, Minimize2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  FileCode2,
  FilePen,
  FileText,
  FolderOpen,
  Globe,
  GitBranch,
  Hand,
  Image as ImageIcon,
  Layers,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  Moon,
  Palette,
  PanelLeft,
  PanelRight,
  Paperclip,
  Pencil,
  Play,
  Plus,
  Power,
  Repeat,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Square,
  Sun,
  Terminal,
  Trash2,
  Upload,
  UserPlus,
  Undo2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type {
  ApprovalPayload,
  BriefingItem,
  ChatAttachment,
  ChatMessage,
  ConnectedAgent,
  MemberQuotaConfig,
  MemberUsageRecord,
  ModelPickerSource,
  PreflightReport,
  ProviderConfig,
  ProviderHealth,
  ThinkingLevel,
  TokenUsage,
  WorkbenchConfig,
  WorkbenchSnapshot,
  WorkflowDefinition,
  WorkflowNodeConfig,
  WorkflowPresetTemplate,
  WorkflowRun,
} from '../shared/types';
import {CodeBuddySettings,capacityLabel} from './components/CodeBuddySettings';
import { CLI_MODEL_SOURCES, configuredModelPickerSources, isCodexSetupName, isCodexSetupProvider, isLoopbackApi, providerModelId } from '../shared/providerModels';
import {
  getNativeThinkingOptions,
  getThinkingFullLabel,
  getThinkingLabel,
} from '../shared/thinkingOptions';
import { api, subscribeEventStream, subscribeAgents, subscribeAssistant, subscribeRun, WorkbenchConflictError } from './api';
import { isSameWorkflowCanvas, useWorkflowPreflight, type WorkflowPreflightScope } from './useWorkflowPreflight';
import { ApprovalModal } from './components/ApprovalModal';
import {CloudAssistant} from './components/CloudAssistant';
import { InviteAgentModal } from './components/InviteAgentModal';
import { MarkdownView } from './components/MarkdownView';
import { MemberAvatar } from './components/MemberAvatar';
import {
  MemberProfileModal,
  type EditableMember,
  type MemberPresence,
} from './components/MemberProfileModal';
import { ProvidersModal } from './components/ProvidersModal';
import { ModelPickerModal } from './components/ModelPickerModal';
import { GuideModal, type GuideTab } from './components/GuideModal';
import {
  TaskWorkspaceDrawer,
  type WorkspaceTab,
} from './components/TaskWorkspaceDrawer';
import {
  WorkbenchModal,
  type WorkbenchModalTab,
  type WorkbenchSaveResult,
} from './components/WorkbenchModal';
import { WorkflowTemplateCanvas, WorktreePanel } from './components/WorkflowTemplateCanvas';
import { CollabBar } from './components/CollabBar';
import { hasMention, mentionPositions, mentionTokens, removeMention } from '../shared/mentions';
import { WorkspacePane } from './components/WorkspacePane';
import { AmbientStage } from './components/AmbientStage';
import { BRAND } from './brand';
import { RinneMascot, RINNE_LINES, RINNE_LINES_EN, type RinneState } from './components/RinneMascot';
import { RinneAssistant } from './components/RinneAssistant';
import { latestFailures, failureBrief, isNetworkBlock } from './failureBrief';
import { SuggestedEdits } from './components/SuggestedEdits';
import { VersionNotice } from './components/VersionNotice';
import { FoldableContent, groupReplies, ReplyGroup } from './components/ReplyGroup';
import { LiveProgress, StepsReview } from './components/LiveSteps';
import {
  AppleSkeletonList,
  AppleSpinner,
  LiquidGlassFilters,
  useAppleTapPulse,
  useLiquidGlassLight,
} from './components/AppleMotion';
import { GlassRange, LiquidGlassDefinitions } from './components/LiquidGlass';
import { SharedBrowserPanel } from './components/SharedBrowserPanel';
import { type DesktopPilotStatus } from './components/DesktopPilotPanel';
import { SkydiveVoiceBar } from './components/SkydiveVoiceBar';
import { useSkydiveVoice } from './hooks/useSkydiveVoice';
import type { AssistantView } from './api';
import { LOCALE_OPTIONS, useI18n } from './i18n';
import { JournalCover, type CoverIssue, type CoverStep } from './components/JournalCover';
import {
  TroubleshootModal,
  buildFileBridgePrompt,
  buildStandbyPrompt,
  diagnoseMessageError,
} from './components/TroubleshootModal';

const draftPrefix = 'ag:room-text:';
const resumeKey = 'ag:resume-draft';
function readDraft(key: string) {
  try { return sessionStorage.getItem(draftPrefix + key) ?? ''; }
  catch { return ''; }
}
function writeDraft(key: string, text: string) {
  try {
    if (text) sessionStorage.setItem(draftPrefix + key, text);
    else sessionStorage.removeItem(draftPrefix + key);
    return true;
  } catch { return false; }
}

const CHAT_TEXT_SIZES = ['compact', 'standard', 'comfortable'] as const;

const QUICK_PROMPTS = [
  {
    title: '评审设计方案', en: 'Review a design', promptEn: 'How should we design one-click Markdown report export for this project?',
    text: '帮我评估：给当前本地项目新增「一键导出 Markdown 报告」功能，方案该怎么设计？',
  },
  {
    title: '规划功能开发', en: 'Plan a feature', promptEn: 'Plan multi-filter search, pagination and CSV export for an order list, including frontend and backend changes.',
    text: '给订单列表增加多条件筛选、后端分页与 CSV 导出，帮我走一遍完整方案和前后端开发。',
  },
];

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatCompactTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString('en-US');
}

function estimateInlineTokens(text: string): number {
  const s = (text || '').trim();
  if (!s) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x30ff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk++;
    } else {
      other++;
    }
  }
  return Math.max(1, Math.ceil(cjk * 0.72 + other / 3.8));
}

function formatTokenTooltip(u: TokenUsage): string {
  const mode =
    u.source === 'api'
      ? '官方 API 精确计数'
      : u.source === 'cli'
        ? 'Claude CLI 官方 JSON 精确计数'
        : u.source === 'agent' && !u.estimated
          ? '成员主动上报精确计数'
          : '本地中英字符校准估算（外部桌面客户端未开放原始计数）';
  const costLine =
    typeof u.costUsd === 'number' && u.costUsd > 0
      ? `\n本次计费：$${u.costUsd.toFixed(4)}`
      : '';
  return `本次消耗：${u.estimated ? '~' : ''}${u.totalTokens.toLocaleString('en-US')} tokens\n输入：${u.inputTokens.toLocaleString('en-US')} · 输出：${u.outputTokens.toLocaleString('en-US')}${costLine}\n来源：${mode}`;
}

const SKINS = [
  { id: 'graphite', label: '石墨' },
  { id: 'apple', label: 'Apple Sequoia' },
  { id: 'terminal', label: '复古终端' },
] as const;
type SkinId = (typeof SKINS)[number]['id'];

// What a room has already approved spending on: auto-relay up to `relay` rounds (-1 = unlimited)
// and real workflow runs.
interface PaidAck {
  relay: number;
  workflow: boolean;
}

interface PaidGuard {
  interrupt: boolean;
  mode: 'chat' | 'workflow';
  overrideContent?: string;
  dryRun: boolean;
  workflowRequest?: WorkflowRunRequest;
  members: { id: string; name: string; billing: 'api' | 'subscription' }[];
  relayRounds: number;
  workflowSteps: number;
  firstInRoom: boolean;
}

interface WorkflowRunRequest extends WorkflowPreflightScope {
  text: string;
  attachments: ChatAttachment[];
}

function ReplyHeader({msg, children, quote, copied, onCopy, onArchive, onRerun, issue}: {
  issue:React.ReactNode;
  msg: ChatMessage;
  children: React.ReactNode;
  quote: React.ReactNode;
  copied: boolean;
  onCopy: () => void;
  onArchive: () => void;
  onRerun?: () => void;
}) {
  const {tr, tl} = useI18n();
  const [panel, setPanel] = useState<'details' | 'actions' | null>(null);
  const id = React.useId();
  const infoButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const usage = msg.usage && msg.usage.totalTokens > 0 ? msg.usage : null;
  const copyLabel = copied ? tr('已复制','Copied') : tr('复制','Copy');
  const failed = msg.status === 'error' && !msg.content.startsWith('已取消等待');
  const hasLogs = !!(msg.logs.length || msg.commandPreview);
  const infoLabel = tr('消息详情','Message details') + (hasLogs ? tr('与执行日志',' and execution log') : '');
  const moreLabel = tr('更多消息操作','More message actions');
  const time = formatTime(msg.createdAt);
  return (
    <div className="reply-header"
      onBlur={e => {
        if (panel === 'actions' && !e.currentTarget.contains(e.relatedTarget)) setPanel(null);
      }}
      onKeyDown={e => {
        if (panel && e.key === 'Escape') {
          e.stopPropagation();
          (panel === 'details' ? infoButton : moreButton).current?.focus();
          setPanel(null);
        }
      }}>
      <div className="studio-ai-head">
        {children}
        <div className="reply-tools">
          <button type="button" ref={infoButton} className="reply-info" title={infoLabel}
            aria-label={time + ' · ' + infoLabel} aria-expanded={panel === 'details'} aria-controls={id}
            onClick={() => setPanel(panel === 'details' ? null : 'details')}>
            <time dateTime={msg.createdAt}>{time}</time>
            {failed && hasLogs && <span>{tr('日志','Log')}</span>}
            <ChevronDown size={13} />
          </button>
          {quote}
          {!msg.retracted && <BookmarkButton id={msg.id} />}
          {msg.content.trim() && <button type="button" className="reply-copy" title={copyLabel}
            aria-label={copyLabel} onClick={onCopy}>
            {copied ? <Check size={15} /> : <Copy size={14} />}
          </button>}
          {!msg.retracted && <button type="button" ref={moreButton} title={moreLabel}
            aria-label={moreLabel} aria-expanded={panel === 'actions'} aria-controls={id}
            onClick={() => setPanel(panel === 'actions' ? null : 'actions')}>
            <MoreHorizontal size={16} />
          </button>}
        </div>
      </div>
      <div id={id} hidden={!panel} className="reply-drawer">
        {panel === 'actions' && <div className="reply-extra">
          {!failed && issue}
          <button type="button" className="turn-action-btn"
            title={tr('保存到全局资料库，供其他会话和模型参考','Share in the global knowledge base')}
            onClick={() => { setPanel(null); moreButton.current?.focus(); onArchive(); }}>
            <BookOpen size={13} />{tr('存为资料','Save to KB')}
          </button>
          {onRerun && <button type="button" className="turn-action-btn"
            onClick={() => { setPanel(null); moreButton.current?.focus(); onRerun(); }}>
            <RotateCcw size={13} />{tr('从此重跑','Rerun here')}
          </button>}
        </div>}
        {panel === 'details' && <div className="reply-inspector">
          <div className="reply-stats">
            <span>{new Date(msg.createdAt).toLocaleString()}</span>
            {msg.stageTitle && <span>{tl(msg.stageTitle)}</span>}
            {!!msg.durationMs && <span>{tr('耗时 ', 'Duration ')}{(msg.durationMs / 1000).toFixed(1)} s</span>}
          </div>
          {usage ? <div className="reply-usage">{formatTokenTooltip(usage)}</div>
            : msg.status === 'done' && !!msg.content.trim() && <div>
              {tr('仅估算回复正文','Estimated reply only')} · ~{formatCompactTokens(estimateInlineTokens(msg.content))} tokens
            </div>}
          {hasLogs && <strong><Terminal size={13} /> {tr('执行日志','Execution log')} · {msg.logs.length}</strong>}
          {msg.commandPreview && <div className="cmd-preview">{msg.commandPreview}</div>}
          {!!msg.logs.length && <div className="log-box" tabIndex={0}>{msg.logs.join('\n')}</div>}
        </div>}
      </div>
    </div>
  );
}

export const App: React.FC = () => {
  const { locale, isEn, setLocale, tr, tl } = useI18n();
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('ag_chat_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  // Keep the user's saved style when switching builds.
  const [skin, setSkin] = useState<SkinId>(() => {
    const saved = localStorage.getItem('ag_chat_skin');
    return SKINS.some((s) => s.id === saved) ? (saved as SkinId) : 'apple';
  });

  // Global pointer-origin Apple Liquid Glass tap wave & cursor-tracking specular sheen
  useAppleTapPulse(skin === 'apple');
  useLiquidGlassLight(skin === 'apple');
  const [sendLaunching, setSendLaunching] = useState(false);
  const chatSubmitting = useRef(false);
  const [composerPulse, setComposerPulse] = useState(false);
  const focusMainComposer = useCallback(() => {
    setComposerPulse(true);
    window.setTimeout(() => setComposerPulse(false), 750);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  }, []);

  // Mascot (Rinne) floating art defaults to tucked away in Apple style (assistant remains 1-click in topbar)
  const [showRinne, setShowRinne] = useState(() => localStorage.getItem('ag_rinne_visible_v2') === '1');
  const [fontStyle, setFontStyle] = useState<'sans' | 'serif' | 'mono'>(() => {
    const saved = localStorage.getItem('ag_chat_font');
    return saved === 'serif' || saved === 'mono' ? saved : 'sans';
  });
  const [textSize, setTextSize] = useState<(typeof CHAT_TEXT_SIZES)[number]>(() => {
    const saved = localStorage.getItem('ag_chat_text_size');
    return saved === 'compact' || saved === 'comfortable' ? saved : 'standard';
  });
  const [appMode, setAppMode] = useState<'simple' | 'pro'>(() => {
    const saved = localStorage.getItem('ag_app_mode_v1');
    return saved === 'simple' ? 'simple' : 'pro';
  });
  const [chatReplyCompact, setChatReplyCompact] = useState<boolean>(() => {
    return localStorage.getItem('ag_chat_reply_compact_v1') !== '0';
  });
  const isSimpleMode = appMode === 'simple';
  const [showAppearanceMenu, setShowAppearanceMenu] = useState(false);
  const appearanceMenuRef = useRef<HTMLDivElement | null>(null);
  const appearanceTriggerRef = useRef<HTMLButtonElement | null>(null);
  // The main input box: drag its top edge for height, its sides for width; remembered, double-click resets
  const [composerSize, setComposerSize] = useState<{ h?: number; w?: number }>(() => {
    try {
      return JSON.parse(localStorage.getItem('ag_composer_size') || '{}') as { h?: number; w?: number };
    } catch {
      return {};
    }
  });
  const composerCardRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    localStorage.setItem('ag_composer_size', JSON.stringify(composerSize));
  }, [composerSize]);
  const startComposerResize = (edge: 'top' | 'left' | 'right') => (e: React.PointerEvent<HTMLDivElement>) => {
    const card = composerCardRef.current;
    const area = textareaRef.current;
    if (!card || !area) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    const startH = area.getBoundingClientRect().height;
    const startW = card.getBoundingClientRect().width;
    // room to the right of the card for the mascot, when she is shown
    const dock = card.parentElement;
    const maxW = Math.max(480, (dock?.clientWidth || window.innerWidth) - (showRinne ? 260 : 48));
    const maxH = Math.max(120, Math.round(window.innerHeight * 0.6));
    document.body.classList.add(edge === 'top' ? 'is-resizing-y' : 'is-resizing-x');
    const onMove = (ev: PointerEvent) => {
      if (edge === 'top') {
        const h = Math.round(Math.min(maxH, Math.max(44, startH + (startY - ev.clientY))));
        setComposerSize((s) => ({ ...s, h }));
      } else {
        // the card is centred, so a side moves both edges: double the pointer's travel
        const dx = (ev.clientX - startX) * (edge === 'right' ? 2 : -2);
        const w = Math.round(Math.min(maxW, Math.max(420, startW + dx)));
        setComposerSize((s) => ({ ...s, w }));
      }
    };
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('is-resizing-y', 'is-resizing-x');
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };
  // RINNE as an assistant: her private chat, what she is doing, and what the user missed while away
  const [rinneOpen, setRinneOpen] = useState(false);
  const [rinneView, setRinneView] = useState<AssistantView | null>(null);
  const [rinneBusy, setRinneBusy] = useState(false);
  const [rinneTyping, setRinneTyping] = useState(false);
  const [rinneBriefing, setRinneBriefing] = useState<BriefingItem[]>([]);

  const [history, renderHistory] = useState(() => newHistory(null));
  const workflow = history.present;
  const historyRef = useRef(history);
  const confirmedHistory = useRef(history);
  const workflowEpoch = useRef(0);
  const workflowWrites = useRef(Promise.resolve());
  const setWorkflow = useCallback((value: WorkflowDefinition | null) => {
    // Loads, template switches and imports start a separate undo timeline.
    workflowEpoch.current++;
    historyRef.current = confirmedHistory.current = newHistory(value);
    renderHistory(historyRef.current);
  }, []);
  const [workflowTemplates, setWorkflowTemplates] = useState<WorkflowPresetTemplate[]>([]);
  const [workbenchSnapshot, setWorkbenchSnapshot] = useState<WorkbenchSnapshot>({
    workbench: { skills: [], plugins: [], knowledge: [], templates: [], schedules: [] },
    revision: '',
  });
  const { workbench } = workbenchSnapshot;
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [providerHealth, setProviderHealth] = useState<Record<string, ProviderHealth>>({});
  const [connectedAgents, setConnectedAgents] = useState<ConnectedAgent[]>([]);
  const [memberUsage, setMemberUsage] = useState<Record<string, MemberUsageRecord>>({});
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [activeRun, setActiveRun] = useState<WorkflowRun | null>(null);

  const [repoPath, setRepoPath] = useState('D:\\video');
  const [defaultRepoPath, setDefaultRepoPath] = useState('D:\\video');
  // Paid-call confirmation waiting for the user's answer
  const [paidGuard, setPaidGuard] = useState<PaidGuard | null>(null);
  // Inline room rename in the sidebar (double-click a room title)
  const [draftsReady, setDraftsReady] = useState(false);
  const [draftFailed, setDraftFailed] = useState(false);
  const [removeRoomId, setRemoveRoomId] = useState<string | null>(null);
  const [deletingRoom, setDeletingRoom] = useState(false);
  const [memberFilter, setMemberFilter] = useState<string | null>(null);
  const memberSearchTrigger = useRef<HTMLButtonElement>(null);
  const closeMemberSearch = () => {
    setMemberFilter(null);
    memberSearchTrigger.current?.focus();
  };
  const [threadFilter, setThreadFilter] = useState<string | null>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const [renamingRoomId, setRenamingRoomId] = useState<string | null>(null);
  const [roomTitleDraft, setRoomTitleDraft] = useState('');
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const {
    scope: workflowCanvas,
    view: workflowPreflight,
    run: runWorkflowPreflight,
    close: dismissWorkflowPreflight,
    isCurrent: isCurrentWorkflow,
  } = useWorkflowPreflight(workflow, repoPath, activeRun?.id);
  const preflightBusy = workflowPreflight?.busy ?? null;
  const [pendingWorkflowRun, setPendingWorkflowRun] = useState<WorkflowRunRequest | null>(null);
  const runPendingOnCanvas = isSameWorkflowCanvas(pendingWorkflowRun, workflowCanvas);
  const activeRoomId = useRef(activeRun?.id);
  activeRoomId.current = activeRun?.id;
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [approvalDrafts, setApprovalDrafts] = useState<Record<string, string>>({});
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [pickedGateId, setPickedGateId] = useState<string | null>(null);
  // user guide (getting started, connecting models, platform rules); holds the tab to open
  const [guideTab, setGuideTab] = useState<GuideTab | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);

  const initialRightPane = (() => {
    try {
      const saved = localStorage.getItem('ag_right_pane');
      if (saved === 'workspace' || saved === 'canvas' || saved === 'drawer' || saved === 'none') {
        return saved;
      }
    } catch {}
    return typeof window !== 'undefined' && window.innerWidth >= 1080 ? 'drawer' : 'none';
  })();
  const [showWorkspace, setShowWorkspace] = useState(initialRightPane === 'drawer');
  // the shared browser panel (desktop): opens by itself when a member starts using it
  const [showSharedBrowser, setShowSharedBrowser] = useState(false);
  const [showDesktopPilot, setShowDesktopPilot] = useState(false);
  const [desktopPilotBadge, setDesktopPilotBadge] = useState<{ mode: string; paused: boolean; pendingCount: number }>({
    mode: 'off',
    paused: false,
    pendingCount: 0,
  });
  const composerVoice = useSkydiveVoice({
    lang: 'zh-CN',
    autoSilenceStop: true,
    onTranscript: (text) => {
      setInput((prev) => (prev.trim() ? `${prev.trimEnd()} ${text}` : text));
      focusTextareaAtEnd();
    },
  });
  useEffect(() => window.desktopApi?.browser?.onReveal(() => setShowSharedBrowser(true)), []);
  useEffect(() => {
    void fetch('/api/desktop/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((s: DesktopPilotStatus | null) => {
        if (s) setDesktopPilotBadge({ mode: s.mode, paused: s.paused, pendingCount: s.pending?.length || 0 });
      })
      .catch(() => undefined);
    return subscribeEventStream('/api/desktop/stream', data => {
      try {
        const msg = JSON.parse(data) as { status?: DesktopPilotStatus };
        if (msg.status) {
          const pendingCount = msg.status.pending?.length || 0;
          setDesktopPilotBadge({ mode: msg.status.mode, paused: msg.status.paused, pendingCount });
          if (pendingCount > 0) setShowDesktopPilot(true);
        }
      } catch {
        // ignore
      }
    });
  }, []);
  const [progressTarget, setProgressTarget] = useState<{ runId: string; nodeId: string } | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('progress');
  const [showCanvas, setShowCanvas] = useState(initialRightPane === 'canvas');
  const [showProjectWorkspace, setShowProjectWorkspace] = useState(initialRightPane === 'workspace');
  const [compactLayout, setCompactLayout] = useState(() => window.matchMedia('(max-width: 840px)').matches);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [desktopCollapsed, setSidebarCollapsed] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.innerWidth < 1180 &&
      (initialRightPane === 'workspace' || initialRightPane === 'canvas'),
  );
  const sidebarCollapsed = compactLayout ? !mobileNavOpen : desktopCollapsed;
  const menuTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 840px)');
    const syncLayout = () => {
      setCompactLayout(query.matches);
      setMobileNavOpen(false);
    };
    query.addEventListener('change', syncLayout);
    setCompactLayout(query.matches);
    return () => query.removeEventListener('change', syncLayout);
  }, []);
  const dismissMobileNav = () => {
    setMobileNavOpen(false);
    requestAnimationFrame(() => menuTrigger.current?.focus({ preventScroll: true }));
  };
  const [sidebarWidthPx, setSidebarWidthPx] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('ag_sidebar_w'));
      if (Number.isFinite(saved) && saved >= 184 && saved <= 320) return saved;
    } catch {}
    return typeof window !== 'undefined' && window.innerWidth <= 960 ? 204 : 228;
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const [sidebarSections, setSidebarSections] = useState<{
    workbench: boolean;
    threads: boolean;
    members: boolean;
  }>(() => {
    try {
      const raw = localStorage.getItem('ag_sidebar_sec');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          workbench: parsed.workbench !== false,
          threads: parsed.threads !== false,
          members: parsed.members !== false,
        };
      }
    } catch {}
    return { workbench: true, threads: true, members: true };
  });
  const [canvasFullscreen, setCanvasFullscreen] = useState(false);
  const [canvasWidthPx, setCanvasWidthPx] = useState<number>(() => {
    if (typeof window === 'undefined') return 560;
    return Math.min(720, Math.max(400, Math.round(window.innerWidth * 0.5)));
  });
  const [isResizingCanvas, setIsResizingCanvas] = useState(false);
  const [workbenchTab, setWorkbenchTab] = useState<WorkbenchModalTab | null>(null);
  const [showCloud,setShowCloud]=useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [showTroubleshoot, setShowTroubleshoot] = useState(false);
  const [showProviders, setShowProviders] = useState(false);
  const [modelPickerSource, setModelPickerSource] = useState<ModelPickerSource | null>(null);
  const [notesKey, setNotesKey] = useState<string | null>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const [reviewKey, setReviewKey] = useState<string | null>(null);
  const [showThinkingMenu, setShowThinkingMenu] = useState(false);
  const [composerPanel, setComposerPanel] = useState<'members' | 'options' | null>(null);
  const [showQuickExtMenu, setShowQuickExtMenu] = useState(false);
  const [showComposerWfMenu, setShowComposerWfMenu] = useState(false);
  const [composerWfQuery, setComposerWfQuery] = useState('');
  const [composerWfConfirmDelId, setComposerWfConfirmDelId] = useState<string | null>(null);
  const [composerWfAiOpen, setComposerWfAiOpen] = useState(false);
  const [composerWfAiPrompt, setComposerWfAiPrompt] = useState('');
  const [composerWfAiBusy, setComposerWfAiBusy] = useState(false);
  const wfAiAbortRef = useRef<AbortController | null>(null);
  const [wfAiGeneratorId, setWfAiGeneratorId] = useState<string>(() => {
    try {
      return localStorage.getItem('wf_ai_generator_id') || 'auto';
    } catch {
      return 'auto';
    }
  });
  const [attachMenuMode, setAttachMenuMode] = useState<'closed' | 'menu' | 'workspace' | 'shared' | 'snippet'>('closed');
  const [wsFileQuery, setWsFileQuery] = useState('');
  const [searchBody,setSearchBody]=useState(false);
  const [limitedSearch,setLimitedSearch]=useState(false);
  const [wsFiles, setWsFiles] = useState<Array<{ line?:number;snippet?:string;relPath: string; absPath: string; name: string; size: number; ext: string }>>([]);
  const [loadingWsFiles, setLoadingWsFiles] = useState(false);
  const [snippetTitle, setSnippetTitle] = useState('');
  const [snippetText, setSnippetText] = useState('');
  const [previewAttachment, setPreviewAttachment] = useState<ChatAttachment | null>(null);
  const previewClose = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!previewAttachment) return;
    const previous = document.activeElement;
    previewClose.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [previewAttachment]);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [runningQuickPluginId, setRunningQuickPluginId] = useState('');
  const [editingMember, setEditingMember] = useState<EditableMember | null>(null);
  const [cbMember,setCbMember]=useState('');
  const [cbLimits,setCbLimits]=useState<Awaited<ReturnType<typeof api.codeBuddyLimits>>>({});
  const [cbError,setCbError]=useState('');
  const [cbLoading,setCbLoading]=useState(false);
  const [cbReload,setCbReload]=useState(0);
  const needsLimits=!!cbMember||showThinkingMenu&&providers.some(p=>p.command==='workbuddy-bundled');
  useEffect(()=>{
    if(!needsLimits)return;
    let active=true;
    setCbLoading(true);setCbError('');
    api.codeBuddyLimits(cbReload>0).then(data=>{if(active)setCbLimits(data)})
      .catch(err=>{if(active){setCbLimits({});setCbError(err.message)}})
      .finally(()=>{if(active)setCbLoading(false)});
    return ()=>{active=false};
  },[needsLimits,cbReload]);
  const [expandedMemberId, setExpandedMemberId] = useState<string | null>(null);
  const [memberContextMenu, setMemberContextMenu] = useState<{
    x: number;
    y: number;
    member: {
      id: string;
      name: string;
      kind: 'agent' | 'provider';
      presence: MemberPresence;
      subtitle: string;
      avatar?: string;
      color: string;
      listening: boolean;
    };
    site?: 'doubao' | 'deepseek';
    page?: 'settings' | 'manage';
    confirmDelete?: boolean;
  } | null>(null);
  const menuAgent=connectedAgents.find(a=>a.id===memberContextMenu?.member.id);
  const [copiedId, setCopiedId] = useState('');
  const [expandedWakeIds, setExpandedWakeIds] = useState<Record<string, boolean>>({});
  const [manualReplyMsgId, setManualReplyMsgId] = useState<string | null>(null);
  const [manualReplyText, setManualReplyText] = useState('');
  const [submittingManualReply, setSubmittingManualReply] = useState(false);
  const [wakeNowTick, setWakeNowTick] = useState(() => Date.now());
  const [autoRelayRounds, setAutoRelayRounds] = useState<number>(() => {
    const raw = localStorage.getItem('ag_auto_relay_rounds');
    if (raw === null) return 4;
    const parsed = Number(raw);
    if (parsed === -1) return -1;
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 999) return Math.floor(parsed);
    return 4;
  });
  const [desktopModels,setDesktopModels]=useState(()=>({
    work:localStorage.getItem('doubao.desktop.model.work')||'',
    chat:localStorage.getItem('doubao.desktop.model.chat')||''
  }));
  const [desktopOtherOnly,setDesktopOtherOnly]=useState(()=>localStorage.getItem('doubao.desktop.otherOnly')!=='false');
  const [desktopMode,setDesktopMode]=useState<'work'|'chat'|'group'>(()=>{const v=localStorage.getItem('doubao.desktop.mode');return v==='chat'||v==='group'?v:'work'});
  const [publicFollowUp,setPublicFollowUp] = useState(false);
  const [conversationMode,setConversationMode] = useState<'auto'|'ordered'|'free'>(() => {
    const mode=localStorage.getItem('ag_conversation_mode');
    return mode==='ordered' || mode==='free' ? mode : 'auto';
  });
  const conversationOptions = [
    {id:'auto',label:tr('自动','Auto'),hint:tr('按消息内容选择发言方式。接龙、轮流讨论会依次进行。','Follow the message. Take turns for chain games or ordered discussions.')},
    {id:'ordered',label:tr('轮流发言','Take turns'),hint:tr('按点名顺序，每人接一句。首轮结束后按接力设置继续。','One sentence at a time in mention order. Relay limits apply after the first pass.')},
    {id:'free',label:tr('自由聊天','Free chat'),hint:tr('同时回复，先说完先显示，不限一句。同步公共消息。开启接力后可互相 @，双人聊天也能用“你觉得呢？”接话。','Start together and reply as ready. Mention participants to continue.')},
  ] as const;
  const conversationChoice=conversationOptions.find(opt=>opt.id===conversationMode)!;
  const [showRelayMenu, setShowRelayMenu] = useState(false);
  // Edit mode: members may change files (CLI members in their own worktree per reply). Not remembered
  // across restarts on purpose, so it is never left on by accident.
  const [editMode, setEditMode] = useState(false);
  const [customRelayInput, setCustomRelayInput] = useState('8');
  const [toast, setToast] = useState('');

  const searchRef = useRef<{ open(): void } | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCursorEndRef = useRef(false);
  const composerFileInputRef = useRef<HTMLInputElement | null>(null);
  const prevOnlineIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!pendingCursorEndRef.current) return;
    pendingCursorEndRef.current = false;
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, [input]);

  useEffect(() => {
    if (!memberContextMenu) return;
    const close = () => setMemberContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMemberContextMenu(null);
    };
    window.addEventListener('click', close);
    const closeOutside = (event: Event) => {
      // Ignore automatic scrolling in the conversation and unrelated panels.
      if (event.target===document || (event.target instanceof Element && event.target.querySelector('.studio-member'))) close();
    };
    window.addEventListener('scroll', closeOutside, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', closeOutside, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [memberContextMenu]);

  React.useLayoutEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('ag_chat_theme', theme);
  }, [theme]);

  React.useLayoutEffect(() => {
    document.documentElement.setAttribute('data-skin', skin);
    localStorage.setItem('ag_chat_skin', skin);
  }, [skin]);

  useEffect(() => {
    document.documentElement.setAttribute('data-font', fontStyle);
    localStorage.setItem('ag_chat_font', fontStyle);
  }, [fontStyle]);

  useEffect(() => {
    document.documentElement.setAttribute('data-text-size', textSize);
    localStorage.setItem('ag_chat_text_size', textSize);
  }, [textSize]);

  useEffect(() => {
    document.documentElement.setAttribute('data-app-mode', appMode);
    localStorage.setItem('ag_app_mode_v1', appMode);
  }, [appMode]);

  useEffect(() => {
    localStorage.setItem('ag_chat_reply_compact_v1', chatReplyCompact ? '1' : '0');
  }, [chatReplyCompact]);

  const handleSwitchAppMode = useCallback(
    (next: 'simple' | 'pro') => {
      if (next === appMode) return;
      setAppMode(next);
      if (next === 'simple') {
        setShowProjectWorkspace(false);
        setShowWorkspace(false);
        setShowSharedBrowser(false);
        setShowDesktopPilot(false);
        setWorkbenchTab(null);
        setShowQuickExtMenu(false);
        setShowThinkingMenu(false);
        setEditMode(false);
        flash(tr('已切换至简洁模式（纯净群聊 + 线性步骤）', 'Switched to Simple Mode (Clean Chat + Steps)'));
      } else {
        flash(tr('已切换至专业模式（自由流程图画布 + 完整工作台）', 'Switched to Pro Mode (Flow Canvas + Full Studio)'));
      }
    },
    [appMode, tr],
  );

  useEffect(() => {
    localStorage.setItem('ag_rinne_visible_v2', showRinne ? '1' : '0');
  }, [showRinne]);

  // Unified Escape & click-outside dismissal for composer popovers and topbar Control Center
  const closeAllComposerPopovers = useCallback(() => {
    setComposerPanel(null);
    setAttachMenuMode('closed');
    setShowQuickExtMenu(false);
    setShowThinkingMenu(false);
    setShowRelayMenu(false);
    setShowComposerWfMenu(false);
    setComposerWfConfirmDelId(null);
  }, []);

  const toggleComposerPopover = useCallback(
    (target: 'attach' | 'ext' | 'thinking' | 'relay' | 'workflow' | 'members' | 'options') => {
      setMentionQuery(null);
      setSlashQuery(null);
      setComposerPanel((cur) => (target === 'members' || target === 'options') && cur !== target ? target : null);
      setShowAppearanceMenu(false);
      setAttachMenuMode((cur) => (target === 'attach' ? (cur === 'closed' ? 'menu' : 'closed') : 'closed'));
      setShowQuickExtMenu((cur) => (target === 'ext' ? !cur : false));
      setShowThinkingMenu((cur) => (target === 'thinking' ? !cur : false));
      setShowRelayMenu((cur) => (target === 'relay' ? !cur : false));
      setShowComposerWfMenu((cur) => (target === 'workflow' ? !cur : false));
      setComposerWfConfirmDelId(null);
    },
    [],
  );

  useEffect(() => {
    const anyComposerPopover =
      composerPanel !== null ||
      attachMenuMode !== 'closed' ||
      showQuickExtMenu ||
      showThinkingMenu ||
      showRelayMenu ||
      showComposerWfMenu;
    if (!anyComposerPopover && !showAppearanceMenu) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (anyComposerPopover && composerCardRef.current && !composerCardRef.current.contains(target)) {
        closeAllComposerPopovers();
      }
      if (
        showAppearanceMenu &&
        appearanceMenuRef.current &&
        !appearanceMenuRef.current.contains(target) &&
        !(appearanceTriggerRef.current && appearanceTriggerRef.current.contains(target))
      ) {
        setShowAppearanceMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeAllComposerPopovers();
        setShowAppearanceMenu(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [
    composerPanel,
    attachMenuMode,
    showQuickExtMenu,
    showThinkingMenu,
    showRelayMenu,
    showComposerWfMenu,
    showAppearanceMenu,
    closeAllComposerPopovers,
  ]);

  const [rinneNotice, setRinneNotice] = useState('');
  const rinneOpenRef = useRef(rinneOpen);
  rinneOpenRef.current = rinneOpen;

  useEffect(() => {
    if (rinneOpen && !rinneView) void api.getAssistant().then(setRinneView).catch(() => undefined);
  }, [rinneOpen, rinneView]);

  // opening her window reads her notices
  useEffect(() => {
    if (!rinneOpen) return;
    setRinneNotice('');
    void api.markAssistantRead().then(setRinneView).catch(() => undefined);
  }, [rinneOpen]);

  // watched rooms and daily tasks: she speaks up on her own
  useEffect(() => {
    void api.getAssistant().then(setRinneView).catch(() => undefined);
    return subscribeAssistant(({ view, notice }) => {
      if (view) setRinneView(view);
      if (!notice) return;
      if (!rinneOpenRef.current) setRinneNotice(notice);
      if (document.visibilityState === 'hidden' && 'Notification' in window) {
        const show = () => new Notification('环音', { body: notice, silent: false });
        if (Notification.permission === 'granted') show();
        else if (Notification.permission !== 'denied') void Notification.requestPermission().then((p) => p === 'granted' && show());
      }
    });
  }, []);

  // Away and back: remember when the window was left; on return after a few minutes, ask what happened
  useEffect(() => {
    const AWAY_KEY = 'ag_rinne_left_at';
    const AWAY_MIN_MS = 3 * 60_000;
    const checkBack = () => {
      const left = localStorage.getItem(AWAY_KEY);
      localStorage.removeItem(AWAY_KEY);
      if (!left || Date.now() - Date.parse(left) < AWAY_MIN_MS) return;
      void api
        .getBriefing(left)
        .then(({ items }) => setRinneBriefing(items))
        .catch(() => undefined);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') localStorage.setItem(AWAY_KEY, new Date().toISOString());
      else checkBack();
    };
    const onLeave = () => localStorage.setItem(AWAY_KEY, new Date().toISOString());
    checkBack(); // the app was closed and opened again
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onLeave);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem('ag_auto_relay_rounds', String(autoRelayRounds));
  }, [autoRelayRounds]);

  useEffect(() => {
    try {
      const pane = showProjectWorkspace
        ? 'workspace'
        : showCanvas
          ? 'canvas'
          : showWorkspace
            ? 'drawer'
            : 'none';
      localStorage.setItem('ag_right_pane', pane);
    } catch {}
  }, [showProjectWorkspace, showCanvas, showWorkspace]);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2600);
  }, []);

  const webFeedback = useWebFeedback(connectedAgents, activeRun?.id || '', flash);

  const ensureInitialRoom = useCallback(async (cwd: string) => {
    const { run } = await api.createRun({
      title: '新协作会话',
      repoPath: cwd,
      executionMode: 'real',
      startWorkflow: false,
    });
    setRuns([run]);
    setActiveRun(run);
  }, []);

  const [localClis,setLocalClis] = useState<Record<string,string>>({});
  const [inventory,setInventory]=useState<import('./components/DesktopClients').Inventory>();
  const [discovering,setDiscovering] = useState(false);
  useEffect(() => {
    if (!showInvite) return;
    let cancelled = false;
    setDiscovering(true);
    api.checkProviders(true).then(({localClis,health,desktopApps})=>{
      if (cancelled) return;
      setInventory(desktopApps);
      setLocalClis(localClis ?? {});
      setProviderHealth(Object.fromEntries(health.map(h=>[h.id,h])));
    }).catch(()=>{ if (!cancelled) flash('检测失败，请在模型池重试'); })
      .finally(()=>{ if (!cancelled) setDiscovering(false); });
    return ()=>{ cancelled=true; };
  }, [showInvite]);
  const refreshProviderHealth = useCallback(async () => {
    try {
      const { health } = await api.checkProviders();
      const map: Record<string, ProviderHealth> = {};
      for (const h of health) map[h.id] = h;
      setProviderHealth(map);
    } catch {
      // ignore health probe error
    }
  }, []);

  // A CLI installed or signed in while the app is open (e.g. Codex) shows up without a restart:
  // re-detect when the window comes back to the front, at most every 20 seconds.
  useEffect(() => {
    let last = Date.now();
    const onFront = () => {
      if (document.visibilityState === 'hidden' || Date.now() - last < 20_000) return;
      last = Date.now();
      void refreshProviderHealth();
    };
    window.addEventListener('focus', onFront);
    document.addEventListener('visibilitychange', onFront);
    return () => {
      window.removeEventListener('focus', onFront);
      document.removeEventListener('visibilitychange', onFront);
    };
  }, [refreshProviderHealth]);

  const refreshMemberUsage = useCallback(async () => {
    try {
      const { usage } = await api.getUsage();
      setMemberUsage(usage);
    } catch {
      // ignore
    }
  }, []);

  const loadInitial = useCallback(async () => {
    const [wfRes, wfTplRes, provRes, runsRes, healthRes, agentsRes, wbRes, usageRes] = await Promise.all([
      api.getWorkflow(),
      api.listWorkflowTemplates().catch(() => ({ templates: [] })),
      api.getProviders(),
      api.listRuns(),
      api.getHealth(),
      api.listAgents(),
      api.getWorkbench().catch(() => null),
      api.getUsage().catch(() => ({ usage: {} as Record<string, MemberUsageRecord> })),
    ]);
    setWorkflow(wfRes.workflow);
    setWorkflowTemplates(wfTplRes.templates);
    if (wbRes) setWorkbenchSnapshot(wbRes);
    setMemberUsage(usageRes.usage || {});
    setProviders(provRes.providers);
    setConnectedAgents(agentsRes.agents);
    prevOnlineIdsRef.current = new Set(
      agentsRes.agents.filter((a) => a.online).map((a) => a.id),
    );
    const defaultCwd = healthRes.cwd || 'D:\\video';
    setDefaultRepoPath(defaultCwd);
    setRepoPath(defaultCwd);

    if (runsRes.runs.length > 0) {
      setRuns(runsRes.runs);
      let resume = '';
      try { resume = sessionStorage.getItem(resumeKey) || ''; } catch { /* tab storage unavailable */ }
      const first = runsRes.runs.find(r => r.id === resume) ?? runsRes.runs[0];
      const path = first.repoPath || defaultCwd;
      const fresh = resume.startsWith('draft:') && readDraft(resume) &&
        (resume === 'draft:' + defaultCwd || runsRes.runs.some(r => 'draft:' + r.repoPath === resume));
      setActiveRun(fresh ? null : first);
      setRepoPath(fresh ? resume.slice(6) : path);
      setInput(prev => prev || readDraft(fresh ? resume : first.id));
    } else {
      await ensureInitialRoom(defaultCwd);
    }

    setDraftsReady(true);
    void refreshProviderHealth();
  }, [ensureInitialRoom, refreshProviderHealth]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    const unsub = subscribeAgents((agents) => {
      setConnectedAgents(agents);
      const newlyOnline = agents.filter(
        (a) => a.online && !prevOnlineIdsRef.current.has(a.id),
      );
      if (newlyOnline.length > 0) {
        flash(`${newlyOnline.map((a) => a.name).join('、')} 已连入聊天室`);
      }
      prevOnlineIdsRef.current = new Set(
        agents.filter((a) => a.online).map((a) => a.id),
      );
    });
    return unsub;
  }, [flash]);

  const lastRoomStatusRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (!activeRun?.id) return;
    const unsub = subscribeRun(activeRun.id, (updated) => {
      if (activeRoomId.current !== updated.id) return;
      const prevStatus = lastRoomStatusRef.current[updated.id];
      lastRoomStatusRef.current[updated.id] = updated.status;
      if (prevStatus && prevStatus !== 'completed' && updated.status === 'completed') {
        flash(
          tr(
            `🎉 工作流「${updated.workflow?.name || '当前工作流'}」已全部完成！可在右侧查看「产出」或导出 Markdown`,
            `🎉 Workflow "${updated.workflow?.name || 'Workflow'}" completed! View Output or export Markdown on the right`,
          ),
        );
      }
      setActiveRun(updated);
      setRuns((prev) => {
        const exists = prev.some((r) => r.id === updated.id);
        if (!exists) return [updated, ...prev];
        return prev.map((r) => (r.id === updated.id ? updated : r));
      });
    });
    return unsub;
  }, [activeRun?.id]);

  const doneAssistantCount = useMemo(
    () => (activeRun?.messages || []).filter((m) => m.role === 'assistant' && m.status === 'done').length,
    [activeRun?.messages],
  );
  useEffect(() => {
    if (doneAssistantCount > 0) {
      void refreshMemberUsage();
      // the server refreshes API balances right after a call; pick that up too
      const t = window.setTimeout(() => void refreshMemberUsage(), 4000);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [doneAssistantCount, refreshMemberUsage]);

  useEffect(() => {
    if (editingMember || expandedMemberId) {
      void refreshMemberUsage();
    }
  }, [editingMember?.id, expandedMemberId, refreshMemberUsage]);

  // Real-time busy/working detection across active chat messages, workflow nodes, and agents
  const busyMemberIds = useMemo(() => {
    const busy = new Set<string>();
    for (const a of connectedAgents) {
      if (a.online && a.busy) busy.add(a.id);
    }
    const inspectRun = (r: WorkflowRun | null | undefined) => {
      if (!r) return;
      for (const m of r.messages || []) {
        if (m.role === 'assistant' && m.status === 'streaming') {
          busy.add(m.senderId);
        }
      }
      if (workflow) {
        for (const n of workflow.nodes) {
          if (r.nodes?.[n.id]?.status === 'running' && n.providerId) {
            busy.add(n.providerId);
          }
        }
      }
    };
    inspectRun(activeRun);
    for (const r of runs) {
      if (r.id !== activeRun?.id && r.status === 'running') {
        inspectRun(r);
      }
    }
    return busy;
  }, [connectedAgents, activeRun, runs, workflow]);

  // Only show actually connected / configured members in member list & @mentions!
  const onlineAgents = useMemo(
    () => connectedAgents.filter((a) => a.online && !isCodexSetupName(a.modelName || a.name) && (!isClientMember(a.id)||a.roomId===activeRun?.id)),
    [connectedAgents,activeRun?.id],
  );

  const offlineAgents = useMemo(
    () => connectedAgents.filter((a) => !a.online && !isCodexSetupName(a.modelName || a.name) && (!isClientMember(a.id)||a.roomId===activeRun?.id)),
    [connectedAgents,activeRun?.id],
  );

  const configuredProviders = useMemo(() => {
    return providers.filter((p) => {
      if (isCodexSetupProvider(p)) return false;
      if (p.connectionType && p.connectionType !== 'cli') {
        const hasConnection = p.apiKey?.trim() || (p.connectionType === 'openai_api' && isLoopbackApi(p.apiBaseUrl));
        return Boolean(hasConnection && p.model?.trim());
      }
      // Exclude unconfigured default powershell placeholder
      if (p.id === 'custom' && p.command.toLowerCase() === 'powershell') {
        return false;
      }
      return Boolean(providerHealth[p.id]?.installed);
    });
  }, [providers, providerHealth]);

  const readyProviders = useMemo(
    () => configuredProviders.filter((p) => !p.offline),
    [configuredProviders],
  );

  const offlineProviders = useMemo(
    () => configuredProviders.filter((p) => Boolean(p.offline)),
    [configuredProviders],
  );

  const activeMembers = useMemo(
    () => [
      ...onlineAgents.map((a) => ({
        id: a.id,
        name: a.name,
        avatar: a.avatar,
        color: a.accentColor || '#10b981',
        presence: (busyMemberIds.has(a.id) ? 'working' : 'idle') as MemberPresence,
        listening: Boolean(a.listening),
        bridgeActive: Boolean(a.lastBridgeAt),
        needsWake: !directDesktopOnly(a.id) && !/^(doubao|deepseek)-web-/.test(a.id) && (!a.trigger || a.trigger.type === 'manual') && !a.listening && !a.lastBridgeAt,
        subtitle: isClientMember(a.id)?(a.id.startsWith('botapi-')?'本机接口':a.id.includes('copy-')?'手动转发':'桌面自动收发'):isDesktopMember(a.id)?'桌面自动收发':a.listening
          ? '零耗长连接监听待命中（@后秒回）'
          : a.lastBridgeAt
            ? '文件夹桥接模式已连通（自动回执）'
            : a.trigger?.type === 'cli'
              ? `外部 CLI · ${a.trigger.command}`
              : '未在监听（发送后需在对方窗口唤醒）',
        thinkingLevel: a.thinkingLevel || ('default' as ThinkingLevel),
        thinkingOptions: getNativeThinkingOptions({
          modelName: a.modelName || a.name,
          id: a.id,
          customOptions: a.thinkingOptions?.length?a.thinkingOptions:['default'],
        }),
        kind: 'agent' as const,
      })),
      ...readyProviders.map((p) => ({
        id: p.id,
        name: p.shortName,
        avatar: p.avatar,
        color: p.accentColor,
        presence: (busyMemberIds.has(p.id) ? 'working' : 'idle') as MemberPresence,
        listening: false,
        bridgeActive: false,
        needsWake: false,
        subtitle: p.connectionType && p.connectionType !== 'cli'
          ? `直连 API · ${p.model || p.id}`
          : `本地订阅 CLI · ${providerModelId(p) || p.command}`,
        thinkingLevel: p.thinkingLevel || ('default' as ThinkingLevel),
        thinkingOptions: getNativeThinkingOptions({
          customOptions:p.command==='workbuddy-bundled'?['default',...(cbLimits[p.model||'']?.efforts||[])]:undefined,
          modelName: providerModelId(p) || p.shortName,
          id: p.id,
          command: p.command,
        }),
        kind: 'provider' as const,
      })),
    ],
    [onlineAgents, readyProviders, busyMemberIds,cbLimits],
  );

  const unverifiedWorkBuddy=useMemo(()=>{
    const ids=new Set(providers.filter(p=>p.command==='workbuddy-bundled').map(p=>p.id));
    for(const msg of activeRun?.messages||[]){
      if(msg.role==='assistant'&&msg.status==='done'&&!msg.retracted&&msg.content.trim()&&!msg.content.includes('[模拟演练]'))ids.delete(msg.senderId);
    }
    return ids;
  },[providers,activeRun?.messages]);
  const failures=useMemo(()=>latestFailures(activeRun?.messages||[],isEn),[activeRun?.messages,isEn]);
  const sidebarMembers = useMemo(() => {
    const offlineList = [
      ...offlineAgents.map((a) => ({
        id: a.id,
        name: a.name,
        avatar: a.avatar,
        color: a.accentColor || '#64748b',
        presence: 'offline' as MemberPresence,
        listening: false,
        bridgeActive: false,
        needsWake: false,
        subtitle: a.trigger?.type === 'cli' ? `外部 CLI · ${a.trigger.command}` : '外部接入模型',
        thinkingLevel: a.thinkingLevel || ('default' as ThinkingLevel),
        kind: 'agent' as const,
      })),
      ...offlineProviders.map((p) => ({
        id: p.id,
        name: p.shortName,
        avatar: p.avatar,
        color: p.accentColor,
        presence: 'offline' as MemberPresence,
        listening: false,
        bridgeActive: false,
        needsWake: false,
        subtitle: p.connectionType && p.connectionType !== 'cli'
          ? `直连 API · ${p.model || p.id}`
          : `本地订阅 CLI · ${p.model || p.command}`,
        thinkingLevel: p.thinkingLevel || ('default' as ThinkingLevel),
        kind: 'provider' as const,
      })),
    ];

    const tierOf = (m: (typeof activeMembers)[number] | (typeof offlineList)[number]) => {
      if (m.presence === 'working') return 0;
      if (m.presence === 'offline') return 4;
      if (m.listening) return 1;
      if (!m.needsWake) return 2;
      return 3;
    };
    return [...activeMembers, ...offlineList].sort((a, b) => tierOf(a) - tierOf(b));
  }, [activeMembers, offlineAgents, offlineProviders]);

  const memberSources=useMemo(()=>{
    const map=new Map<string,MemberSource>();
    for(const a of connectedAgents)map.set(a.id,agentSource(a));
    for(const p of providers)map.set(p.id,providerSource(p));
    return map;
  },[connectedAgents,providers]);
  const labelFor=useCallback((id:string,name:string)=>memberLabel(name,memberSources.get(id),isEn),[memberSources,isEn]);
  const authorLabel=(msg:ChatMessage,name:string)=>memberLabel(name,messageSource(msg,memberSources.get(msg.senderId)),isEn);

  const memberProfileMap = useMemo(() => {
    const map: Record<string, EditableMember> = {};
    for (const a of connectedAgents) {
      map[a.id] = {
        id: a.id,
        name: a.name,
        avatar: a.avatar,
        color: a.accentColor || '#10b981',
        presence: !a.online ? 'offline' : busyMemberIds.has(a.id) ? 'working' : 'idle',
        kind: 'agent',
        subtitle: a.trigger?.type === 'cli' ? `外部 CLI · ${a.trigger.command}` : '外部接入模型',
      };
    }
    for (const p of providers) {
      const isOnline = !p.offline && configuredProviders.some((cp) => cp.id === p.id);
      map[p.id] = {
        id: p.id,
        name: p.shortName,
        avatar: p.avatar,
        color: p.accentColor || '#18181b',
        presence: !isOnline ? 'offline' : busyMemberIds.has(p.id) ? 'working' : 'idle',
        kind: 'provider',
        subtitle: p.connectionType && p.connectionType !== 'cli'
          ? `直连 API · ${p.model || p.id}`
          : `本地订阅 CLI · ${p.model || p.command}`,
      };
    }
    return map;
  }, [connectedAgents, providers, configuredProviders, busyMemberIds]);

  const handleToggleMemberOnline = async (
    member: { id: string; name: string; kind: 'agent' | 'provider' },
    nextOnline: boolean,
  ) => {
    if (member.kind === 'agent') {
      const { agent } = await api.renameAgent(member.id, { online: nextOnline });
      setConnectedAgents((prev) =>
        prev.map((item) => (item.id === agent.id ? agent : item)),
      );
    } else {
      const res = await api.patchProvider(member.id, { offline: !nextOnline });
      setProviders(res.providers);
    }
    if (!nextOnline) {
      setSelectedTargets((prev) => prev.filter((id) => id !== member.id));
    }
    flash(`${member.name} 已${nextOnline ? '恢复在线（空闲）' : '设为离线'}`);
  };

  const handleSaveMemberProfile = async (
    member: EditableMember,
    payload: { name: string; avatar: string; accentColor: string },
  ) => {
    const oldName = member.name;
    if (member.kind === 'agent') {
      const { agent } = await api.renameAgent(member.id, {
        displayName: payload.name,
        avatar: payload.avatar,
        accentColor: payload.accentColor,
      });
      setConnectedAgents((prev) =>
        prev.map((item) => (item.id === agent.id ? agent : item)),
      );
    } else {
      const res = await api.patchProvider(member.id, {
        ...(payload.name !== oldName ? { shortName: payload.name } : {}),
        avatar: payload.avatar,
        accentColor: payload.accentColor,
      });
      setProviders(res.providers);
    }
    if (oldName && oldName !== payload.name) {
      setInput((prev) =>
        prev.includes(`@${oldName}`)
          ? prev.replaceAll(`@${oldName}`, `@${payload.name}`)
          : prev,
      );
    }
    flash(`已更新「${payload.name}」的昵称与头像`);
  };

  const handleSetThinkingLevel = async (
    member: { id: string; name: string; kind: 'agent' | 'provider' },
    level: ThinkingLevel,
  ) => {
    try {
      if (member.kind === 'agent') {
        await api.renameAgent(member.id, { thinkingLevel: level });
      } else {
        const res = await api.patchProvider(member.id, { thinkingLevel: level });
        setProviders(res.providers);
      }
      flash(`${member.name} 思考程度已设为「${getThinkingFullLabel(level)}」`);
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    }
  };

  const activeMemberIds = useMemo(
    () => activeMembers.map((m) => m.id),
    [activeMembers],
  );

  const broadcastIds = activeMemberIds.filter(id => !directDesktopOnly(id));
  const hasDirectOnly = broadcastIds.length !== activeMemberIds.length;
  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.trim().toLowerCase();
    const list: Array<{ id: string; name: string; color: string; avatar?: string; isAll?: boolean }> = [];
    if (activeMembers.length > 1 && (!q || '全员all'.includes(q))) {
      list.push({ id: '__all__', name: '全员', color: '#8a8a93', isAll: true });
    }
    for (const m of activeMembers) {
      if (!q || labelFor(m.id,m.name).toLowerCase().includes(q) || m.id.toLowerCase().includes(q)) {
        list.push(m);
      }
    }
    return list;
  }, [mentionQuery, activeMembers,labelFor]);

  const detectMentionQuery = (text: string, cursorPos: number | null) => {
    const pos = cursorPos ?? text.length;
    const before = text.slice(0, pos);
    const match = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (match) {
      setMentionQuery(match[1]);
      setMentionIndex(0);
      setSlashQuery(null);
      return;
    }
    setMentionQuery(null);

    const slashMatch = before.match(/(?:^|\s)\/([^\s/]*)$/);
    if (slashMatch) {
      setSlashQuery(slashMatch[1]);
      setSlashIndex(0);
    } else {
      setSlashQuery(null);
    }
  };

  type SlashCandidate =
    | { id: string; kind: 'skill'; name: string; trigger?: string; desc: string; prompt: string }
    | { id: string; kind: 'template'; name: string; desc: string; prompt: string; mode: 'chat' | 'workflow' }
    | { id: string; kind: 'plugin'; name: string; desc: string; pluginId: string };

  const slashSkillCandidates = useMemo<SlashCandidate[]>(() => {
    if (slashQuery === null) return [];
    const q = slashQuery.trim().toLowerCase();
    const list: SlashCandidate[] = [];

    for (const s of workbench.skills) {
      if (!s.enabled) continue;
      const trig = (s.trigger || '').replace(/^\//, '').toLowerCase();
      if (!q || trig.includes(q) || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)) {
        list.push({
          id: s.id,
          kind: 'skill',
          name: s.name,
          trigger: s.trigger,
          desc: s.description,
          prompt: s.prompt,
        });
      }
    }

    for (const t of workbench.templates) {
      if (!q || t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)) {
        list.push({
          id: t.id,
          kind: 'template',
          name: t.name,
          desc: `${t.mode === 'workflow' ? '板块流程' : '群聊模板'} · ${t.description}`,
          prompt: t.prompt,
          mode: t.mode,
        });
      }
    }

    for (const p of workbench.plugins) {
      if (!p.enabled || p.kind !== 'cli_tool') continue;
      if (!q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q) || 'run工具插件'.includes(q)) {
        list.push({
          id: p.id,
          kind: 'plugin',
          name: `运行：${p.name}`,
          desc: `本地执行并自动将结果附到输入框 · ${p.command || ''}`,
          pluginId: p.id,
        });
      }
    }

    return list;
  }, [slashQuery, workbench]);

  const [expandedDraft, setExpandedDraft] = useState(false);
  const longDraft = input.length >= 160 || input.split('\n', 5).length >= 5;
  const choices = slashQuery !== null ? slashSkillCandidates : mentionCandidates;
  const selectedChoice = slashQuery !== null ? slashIndex : mentionIndex;
  const menuOpen = choices.length > 0;
  const pluginChoice = slashSkillCandidates[slashIndex]?.kind === 'plugin';
  const suggestionRef = useRef<HTMLDivElement>(null);
  const toggleDraft = () => {
    setExpandedDraft(v => !v);
    textareaRef.current?.focus({ preventScroll: true });
  };
  React.useLayoutEffect(() => {
    const list = suggestionRef.current;
    const card = composerCardRef.current;
    if (!menuOpen || !list || !card) return;
    const fit = () => {
      list.style.maxHeight = Math.max(60, Math.min(330, card.getBoundingClientRect().top - 24)) + 'px';
      const row = list.querySelector<HTMLElement>('[aria-selected=true]');
      if (!row) return;
      const bottom = row.offsetTop + row.offsetHeight + 5;
      if (row.offsetTop - 5 < list.scrollTop) list.scrollTop = row.offsetTop - 5;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(card);
    window.addEventListener('resize', fit);
    return () => { observer.disconnect(); window.removeEventListener('resize', fit); };
  }, [menuOpen, selectedChoice, mentionQuery, slashQuery, choices.length]);

  const handleRunPluginIntoComposer = async (pluginId: string, pluginName: string) => {
    if (runningQuickPluginId) return;
    setRunningQuickPluginId(pluginId);
    try {
      const res = await api.testWorkbenchPlugin(pluginId, repoPath);
      setWorkbenchSnapshot({ workbench: res.workbench, revision: res.revision });
      const snippet = `\n【${pluginName} 执行结果】\n\`\`\`\n${res.result.message}\n\`\`\`\n`;
      setInput((prev) => `${prev.replace(/(?:^|\s)\/[^\s/]*$/, '').trimEnd()}${prev.trim() ? '\n' : ''}${snippet.trimStart()}`);
      setSlashQuery(null);
      setShowQuickExtMenu(false);
      flash(res.result.ok ? `已运行「${pluginName}」并将结果填入输入框` : `「${pluginName}」执行异常`);
      requestAnimationFrame(() => textareaRef.current?.focus());
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningQuickPluginId('');
    }
  };

  const applySlashCandidate = (item: SlashCandidate) => {
    if (item.kind === 'plugin') {
      void handleRunPluginIntoComposer(item.pluginId, item.name.replace(/^运行：/, ''));
      return;
    }
    const el = textareaRef.current;
    const pos = el?.selectionStart ?? input.length;
    const before = input.slice(0, pos);
    const after = input.slice(pos);
    const replacedBefore = before.replace(/\/([^\s/]*)$/, () => item.prompt);
    setInput(`${replacedBefore}${after}`);
    setSlashQuery(null);
    requestAnimationFrame(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(replacedBefore.length, replacedBefore.length);
      }
    });
  };

  const handleArchiveMessageToKnowledge = async (msg: ChatMessage) => {
    const firstLine = msg.content
      .replace(/^#+\s*/gm, '')
      .split(/\r?\n/)
      .find((l) => l.trim())
      ?.slice(0, 32);
    const title = firstLine || `${msg.senderName} 的回复总结`;
    const nextDoc = {
      id: `kb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      title,
      content: msg.content.slice(0, 16000),
      pinned: true,
      source: 'manual' as const,
      updatedAt: new Date().toISOString(),
    };
    await handleSaveWorkbench(
      { ...workbench, knowledge: [nextDoc, ...workbench.knowledge] },
      `已存入全局资料库「${title}」（所有模型可用）`,
    );
  };

  const isTextLikeFile = (file: File): boolean => {
    if (file.type.startsWith('text/')) return true;
    if (
      file.type === 'application/json' ||
      file.type === 'application/xml' ||
      file.type === 'application/javascript'
    ) {
      return true;
    }
    return /\.(md|txt|json|ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|c|cpp|h|css|scss|html|xml|yaml|yml|toml|ini|env|sql|csv|sh|ps1|log)$/i.test(
      file.name,
    );
  };

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`));
      reader.onload = () => {
        const str = String(reader.result || '');
        const comma = str.indexOf(',');
        resolve(comma >= 0 ? str.slice(comma + 1) : str);
      };
      reader.readAsDataURL(file);
    });

  const handleAttachFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    if (uploadingFiles) {
      flash(tr('正在上传附件，请稍后再添加', 'Wait for the current upload to finish'));
      return;
    }
    const list = Array.from(files).slice(0, 8);
    setUploadingFiles(true);
    try {
      let roomId = activeRun?.id;
      if (!roomId) {
        const { run } = await api.createRun({
          repoPath,
          executionMode: 'real',
          startWorkflow: false,
        });
        setRuns((prev) => [run, ...prev]);
        setActiveRun(run);
        roomId = run.id;
      }

      const uploaded: ChatAttachment[] = [];
      for (const file of list) {
        if (file.size > 15 * 1024 * 1024) {
          flash(`文件「${file.name}」超过 15MB，已跳过`);
          continue;
        }
        const dataBase64 = await readFileAsBase64(file);
        const textContent = isTextLikeFile(file)
          ? (await file.text()).slice(0, 40000)
          : undefined;
        const { attachment } = await api.uploadFile(roomId, {
          name: file.name || `paste_${Date.now()}.png`,
          mimeType: file.type || 'application/octet-stream',
          dataBase64,
          textContent,
        });
        uploaded.push(attachment);
      }

      if (uploaded.length > 0) {
        setPendingAttachments((prev) => [...prev, ...uploaded]);
        const extra = files.length - list.length;
        flash(extra > 0
          ? tr(`已添加 ${uploaded.length} 个附件，超出单次上限的 ${extra} 个请另行添加`, `Added ${uploaded.length} files. Add the remaining ${extra} separately.`)
          : tr(`已添加 ${uploaded.length} 个附件`, `Added ${uploaded.length} files`));
        requestAnimationFrame(() => textareaRef.current?.focus());
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : '文件上传失败');
    } finally {
      setUploadingFiles(false);
    }
  };

  const roomFiles=useMemo(()=>[...new Map((activeRun?.messages||[]).filter(m=>m.role==='user'&&!m.retracted)
    .flatMap(m=>m.attachments||[]).filter(a=>a.url&&a.savedPath).reverse().map(a=>[a.id,a])).values()],[activeRun?.messages]);
  async function reuseFile(id:string){
    if(uploadingFiles||!activeRun)return;
    setUploadingFiles(true);
    try{
      const resp=await fetch('/api/runs/'+encodeURIComponent(activeRun.id)+'/shared-files/'+encodeURIComponent(id));
      if(!resp.ok)throw Error(tr('副本不可用，请重新上传','Copy unavailable. Upload again.'));
      const {attachment}=await resp.json() as {attachment:ChatAttachment};
      if(activeRoomId.current!==activeRun.id)return;
      setPendingAttachments(old=>old.some(a=>a.id===id)?old:[...old,attachment]);
      setAttachMenuMode('closed');focusMainComposer();
    }catch(err){flash(err instanceof Error?err.message:'读取失败')}
    finally{setUploadingFiles(false)}
  }
  const workspaceSearch=useRef(0);
  const openWorkspaceFilePicker = async (query = '',body=false) => {
    const search=++workspaceSearch.current;
    setSearchBody(body);setLimitedSearch(false);
    setAttachMenuMode('workspace');
    setLoadingWsFiles(true);
    try {
      if(body){await new Promise(resolve=>setTimeout(resolve,240));if(workspaceSearch.current!==search)return}
      const res = await api.listWorkspaceFiles(repoPath, query,body);
      if(workspaceSearch.current===search)setLimitedSearch(Boolean(res.limited));
      if(workspaceSearch.current===search)setWsFiles(res.files);
    } catch {
      if(workspaceSearch.current===search)setWsFiles([]);
    } finally {
      if(workspaceSearch.current===search)setLoadingWsFiles(false);
    }
  };

  const handleAttachWorkspaceFile = async (absPath: string) => {
    setUploadingFiles(true);
    try {
      let roomId = activeRun?.id;
      if (!roomId) {
        const { run } = await api.createRun({
          repoPath,
          executionMode: 'real',
          startWorkflow: false,
        });
        setRuns((prev) => [run, ...prev]);
        setActiveRun(run);
        roomId = run.id;
      }
      const { attachment } = await api.attachLocalFile(roomId, absPath,searchBody?wsFileQuery:undefined);
      setPendingAttachments((prev) => [...prev, attachment]);
      setAttachMenuMode('closed');
      flash(`已引用工作区文件「${attachment.name}」`);
      requestAnimationFrame(() => textareaRef.current?.focus());
    } catch (err) {
      flash(err instanceof Error ? err.message : '引用文件失败');
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleAddSnippetAttachment = async () => {
    const content = snippetText.trim();
    if (!content) return;
    const rawName = snippetTitle.trim() || `代码片段_${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }).replace(':', '')}`;
    const finalName = /\.[a-z0-9]+$/i.test(rawName) ? rawName : `${rawName}.txt`;
    setUploadingFiles(true);
    try {
      let roomId = activeRun?.id;
      if (!roomId) {
        const { run } = await api.createRun({
          repoPath,
          executionMode: 'real',
          startWorkflow: false,
        });
        setRuns((prev) => [run, ...prev]);
        setActiveRun(run);
        roomId = run.id;
      }
      const bytes = new TextEncoder().encode(content);
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      const { attachment } = await api.uploadFile(roomId, {
        name: finalName,
        mimeType: 'text/plain',
        dataBase64: btoa(bin),
        textContent: content.slice(0, 40000),
      });
      setPendingAttachments((prev) => [...prev, attachment]);
      setSnippetTitle('');
      setSnippetText('');
      setAttachMenuMode('closed');
      flash(`已添加文本片段「${finalName}」`);
      requestAnimationFrame(() => textareaRef.current?.focus());
    } catch (err) {
      flash(err instanceof Error ? err.message : '添加片段失败');
    } finally {
      setUploadingFiles(false);
    }
  };

  const getFileExtBadge = (name: string): string => {
    const m = name.match(/\.([a-z0-9]{1,5})$/i);
    return (m ? m[1] : 'FILE').toUpperCase();
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const handleSaveWorkbench = async (next: WorkbenchConfig, toastMsg?: string): Promise<WorkbenchSaveResult> => {
    try {
      const saved = await api.saveWorkbench(workbenchSnapshot, next);
      setWorkbenchSnapshot(saved);
      if (toastMsg) flash(toastMsg);
      return { ok: true };
    } catch (error) {
      let message = error instanceof Error ? error.message : tr('保存失败，请重试。', 'Save failed. Try again.');
      if (error instanceof WorkbenchConflictError) {
        setWorkbenchSnapshot(error.latest);
        message = tr('工作台已更新，请核对最新配置后重试。', 'The workbench has changed. Review the latest configuration and try again.');
      }
      flash(message);
      return { ok: false, error: message };
    }
  };

  const handleTestPlugin = async (pluginId: string) => {
    try {
      const res = await api.testWorkbenchPlugin(pluginId, repoPath);
      setWorkbenchSnapshot({ workbench: res.workbench, revision: res.revision });
      flash(
        res.result.ok
          ? `插件检测通过 (${res.result.latencyMs}ms)`
          : `插件检测失败：${res.result.message.slice(0, 60)}`,
      );
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRunSchedule = async (scheduleId: string) => {
    try {
      const res = await api.runScheduledTask(scheduleId, activeRun?.id);
      setWorkbenchSnapshot({ workbench: res.workbench, revision: res.revision });
      flash(res.ok ? `已触发执行：${res.message}` : `触发失败：${res.message}`);
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    }
  };

  const insertMentionFromPopup = (item: { id: string; name: string; isAll?: boolean }) => {
    const el = textareaRef.current;
    const pos = el?.selectionStart ?? input.length;
    const before = input.slice(0, pos);
    const after = input.slice(pos);
    const replacedBefore = before.replace(/@([^\s@]*)$/, `@${item.name} `);
    const nextText = `${replacedBefore}${after}`;
    setInput(nextText);
    setMentionQuery(null);

    if (item.isAll) {
      setSelectedTargets(mentionedRecipients(nextText));
    } else {
      setSelectedTargets((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
    }

    requestAnimationFrame(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(replacedBefore.length, replacedBefore.length);
      }
    });
  };

  const focusTextareaAtEnd = (_expectedLength?: number) => {
    pendingCursorEndRef.current = true;
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      pendingCursorEndRef.current = false;
      const pos = el.value.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const mentionMemberQuick = (id: string, name: string) => {
    setSelectedTargets((prev) => (prev.includes(id) ? prev : [...prev, id]));
    let nextLen: number | undefined;
    setInput((prev) => {
      if (hasMentionTag(prev, name)) {
        nextLen = prev.length;
        return prev;
      }
      const next = appendMentionTag(prev, name);
      nextLen = next.length;
      return next;
    });
    setMentionQuery(null);
    focusTextareaAtEnd(nextLen);
  };

  // Keep selectedTargets strictly synced with actually connected members
  useEffect(() => {
    setSelectedTargets((prev) => prev.filter((id) => activeMemberIds.includes(id)));
  }, [activeMemberIds]);

  const combinedProviders = useMemo<ProviderConfig[]>(() => {
    const agentAsProviders: ProviderConfig[] = onlineAgents.map((a) => ({
      id: a.id,
      name: `${a.name}（在线）`,
      shortName: a.name,
      accentColor: a.accentColor,
      subscriptionHint: '主动接入的外部 Agent',
      command: 'agent-join',
      args: [],
      inputMode: 'stdin',
      installCmd: '',
      loginCmd: '',
      docsHint: '',
      timeoutSec: 600,
    }));
    return [...agentAsProviders, ...readyProviders, ...providers.filter((p) => !readyProviders.some((r) => r.id === p.id))];
  }, [onlineAgents, readyProviders, providers]);

  // An unsent room is local to this workspace. Normal dispatch creates the run on first send.
  const roomDrafts = useRef(new Map<string, { text: string; targets: string[]; files: ChatAttachment[] }>());
  const draftKey = activeRun?.id ?? 'draft:' + repoPath;
  React.useLayoutEffect(() => { setExpandedDraft(false); }, [draftKey]);
  // Keep only text in this tab; attachments and recipient choices stay in memory.
  useEffect(() => {
    if (!draftsReady) return;
    const ok = writeDraft(draftKey, input);
    setDraftFailed(!ok);
    try {
      if (input && ok) sessionStorage.setItem(resumeKey, draftKey);
      else sessionStorage.removeItem(resumeKey);
    } catch { /* No persistence in restricted browser contexts. */ }
  }, [draftKey, input, draftsReady]);

  const switchRoom = (next: WorkflowRun | null, discarded = false) => {
    if (next?.id === activeRun?.id) return;
    if (!discarded && (uploadingFiles || chatSubmitting.current || runningQuickPluginId || deletingRoom)) {
      flash(tr('请等当前操作完成后再切换会话', 'Wait for the current operation to finish.'));
      return;
    }
    const drafts = roomDrafts.current;
    const from = activeRun?.id ?? 'draft:' + repoPath;
    const to = next?.id ?? 'draft:' + repoPath;
    if (!discarded && (input || pendingAttachments.length || selectedTargets.length)) {
      drafts.set(from, { text: input, targets: selectedTargets, files: pendingAttachments });
    } else drafts.delete(from);
    const saved = drafts.get(to);
    drafts.delete(to);
    setInput(saved?.text ?? readDraft(to));
    setSelectedTargets(saved?.targets.filter(id => activeMemberIds.includes(id)) ?? []);
    setPendingAttachments(saved?.files ?? []);
    setRemoveRoomId(null);
    setRenamingRoomId(null);
    setPaidGuard(null);
    setMentionQuery(null);
    setSlashQuery(null);
    closeAllComposerPopovers();
    setActiveRun(next);
    if (next?.repoPath) setRepoPath(next.repoPath);
  };

  const handleNewRoom = () => {
    switchRoom(null);
    setThreadFilter(null);
    focusMainComposer();
  };

  const insertExample = (text: string) => {
    setInput(previous => {
      if (!previous.trim()) return text;
      return previous.trimEnd().endsWith(text) ? previous : previous.trimEnd() + '\n\n' + text;
    });
    focusTextareaAtEnd();
  };

  const handleDeleteRoom = async (roomId: string) => {
    if (deletingRoom || runs.length < 2 || removeRoomId !== roomId) return;
    setDeletingRoom(true);
    try {
      await api.deleteRun(roomId);
      roomDrafts.current.delete(roomId);
      writeDraft(roomId, '');
      setRuns(prev => prev.filter(r => r.id !== roomId));
      if (activeRoomId.current === roomId) switchRoom(runs.find(r => r.id !== roomId)!, true);
      setRemoveRoomId(null);
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingRoom(false);
    }
  };

  const handleRenameAgent = async (
    agentId: string,
    payload: {
      modelName?: string;
      relayName?: string;
      online?: boolean;
      trigger?: ConnectedAgent['trigger'];
    },
  ) => {
    const { agent } = await api.renameAgent(agentId, payload);
    setConnectedAgents((prev) =>
      prev.map((item) => (item.id === agent.id ? agent : item)),
    );
    flash(`已更新「${agent.name}」配置`);
  };

  const handleDeleteAgent = async (agentId: string) => {
    await api.deleteAgent(agentId);
    setSelectedTargets((prev) => prev.filter((id) => id !== agentId));
    setExpandedMemberId((prev) => (prev === agentId ? null : prev));
    flash('已移出该接入成员');
  };

  const handleRemoveMember = async (target: {
    id: string;
    name: string;
    kind: 'agent' | 'provider';
  }) => {
    if (target.kind === 'agent') {
      await api.deleteAgent(target.id);
      setConnectedAgents((prev) => prev.filter((a) => a.id !== target.id));
      setSelectedTargets((prev) => prev.filter((id) => id !== target.id));
      setExpandedMemberId((prev) => (prev === target.id ? null : prev));
      setEditingMember((prev) => (prev?.id === target.id ? null : prev));
      flash(`已移除成员「${target.name}」`);
      return;
    }
    if (providers.length <= 1 && connectedAgents.length === 0) {
      throw new Error('至少需要保留 1 个模型池配置');
    }
    const nextProviders = providers.filter((p) => p.id !== target.id);
    const { providers: saved } = await api.saveProviders(nextProviders);
    setProviders(saved);
    setSelectedTargets((prev) => prev.filter((id) => id !== target.id));
    setExpandedMemberId((prev) => (prev === target.id ? null : prev));
    setEditingMember((prev) => (prev?.id === target.id ? null : prev));
    flash(`已从模型池移除「${target.name}」`);
  };

  const hasMentionTag = (text: string, name: string): boolean => {
    const escaped = `@${name}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|\\s)${escaped}(?=\\s|$)`, 'i').test(text);
  };

  const appendMentionTag = (text: string, name: string): string => {
    if (hasMentionTag(text, name)) return text;
    if (!text.trim()) return `@${name} `;
    // Keep all @mentions grouped cleanly before user body text, or append after existing trailing @mentions
    return `${text.trimEnd()} @${name} `;
  };

  const mentionedRecipients = (text: string) => {
    const matchedIds: string[] = [];
    const positions=new Map<string,number>();
    const locate=(id:string,name:string)=>{
      const position=mentionPositions(text,name)[0];
      if(position!==undefined) positions.set(id,Math.min(positions.get(id) ?? Infinity,position));
    };
    const lowerText = text.toLowerCase();
    if (/(?:^|\s)@(?:全员|all)(?=\s|$)/i.test(text)) {
      matchedIds.push(...activeMemberIds);
    }

    // 1. Exact full-name match (longest name first so "Gemini 4 Hydrogen" doesn't collide with "Gemini 4 Neon");
    //    an "@" inside an email address or domain (help@codex.example) is not a mention
    let remainingText = lowerText;
    const sortedByLen = [...activeMembers].sort((a, b) => b.name.length - a.name.length);
    for (const m of sortedByLen) {
      if (hasMention(remainingText, m.name)) {
        matchedIds.push(m.id);
        locate(m.id,m.name);
        remainingText = removeMention(remainingText, m.name);
      }
    }

    // 2. Fallback short-token @word match for remaining unmatched @tokens
    const explicitTokens = mentionTokens(remainingText);
    for (const token of explicitTokens) {
      if (isCodexSetupName(token)) continue;
      if (token === '全员' || token === 'all') {
        matchedIds.push(...activeMemberIds);
        continue;
      }
      for (const m of activeMembers) {
        const lowerName = m.name.toLowerCase();
        if (lowerName.includes(token) || m.id.toLowerCase().includes(token)) {
          matchedIds.push(m.id);
          locate(m.id,token);
        }
      }
    }
    return Array.from(new Set(matchedIds)).filter(id=>!directDesktopOnly(id)||activeMembers.some(m=>m.id===id && hasMention(text,m.name))).sort((a,b)=>(positions.get(a)??Infinity)-(positions.get(b)??Infinity));
  };

  const typedRecipients = useMemo(() => mentionedRecipients(input.trim()), [input, activeMembers, activeMemberIds]);
  const explicitRecipients = chatTargets(typedRecipients, selectedTargets);

  const targetsDesktop = explicitRecipients.some(isDesktopMember);
  const hasBinary=pendingAttachments.some(a=>!a.textContent?.trim());
  const sharedHint=[...new Set(explicitRecipients.map(id=>{
    if(isDesktopMember(id))return '';
    if(id.startsWith('bot'))return hasBinary?tr('助理需要文本附件','Text attachments required'):tr('助理 · 文本','Assistant · text');
    if(isClientMember(id))return hasBinary?tr('桌面端需可提取的文字','Desktop requires text'):tr('桌面端 · 文本','Desktop · text');
    const via=memberSources.get(id);
    if(via==='web')return hasBinary?tr('网页 · 上传原文件','Web · upload'):tr('网页 · 文本','Web · text');
    if(via==='api')return hasBinary?tr('API · 图片或 PDF','API · image or PDF'):tr('API · 文本','API · text');
    if(via==='cli')return tr('CLI · 文件副本','CLI · file copy');
    return '';
  }).filter(Boolean))].join(' / ');
  const [desktopCheck, setDesktopCheck] = useState<Awaited<ReturnType<typeof readDesktopStatus>>>();
  const desktopRevision = useRef(0);
  const checkDesktop = useCallback(async () => {
    const revision = ++desktopRevision.current;
    const result = await readDesktopStatus(isEn);
    if (revision === desktopRevision.current) setDesktopCheck(result);
    return result;
  }, [isEn]);
  const [viewingDesktop,setViewingDesktop] = useState(false);
  const viewLabel = viewingDesktop ? tr('正在打开…','Opening…') : desktopCheck?.editor==='closed'
    ? tr('启动豆包','Launch Doubao') : tr('查看豆包','View Doubao');
  async function viewDoubao(){
    if(viewingDesktop)return;
    setMemberContextMenu(null);
    setViewingDesktop(true);
    try {
      const action=desktopCheck?.editor==='closed'?'launch':'view';
      const response=await fetch('/api/doubao-desktop/'+action,{
        method:'POST',headers:{'Content-Type':'application/json','X-Relay-UI':'1'},
        body:'{}',signal:AbortSignal.timeout(24000)
      });
      const result=await response.json();
      if(!response.ok)flash(result.error || tr('无法打开豆包','Cannot open Doubao'));
    } catch {flash(tr('未确认打开，请检查豆包窗口','Check the Doubao window'))}
    finally{setViewingDesktop(false);void checkDesktop()}
  }
  const desktopOnline = activeMemberIds.includes(directOnlyId);
  const desktopMenuOpen = memberContextMenu?.member.id === directOnlyId;
  const acceptDesktopStatus = useCallback((next: Awaited<ReturnType<typeof readDesktopStatus>>) => {
    ++desktopRevision.current;
    setDesktopCheck(next);
  }, []);
  useEffect(() => {
    if (!desktopOnline && !targetsDesktop && !desktopMenuOpen) {
      setDesktopCheck(undefined);
      return;
    }
    let stopped = false;
    let reading = false;
    let timer: number | undefined;
    const check = async () => {
      window.clearTimeout(timer);
      if (stopped || document.hidden || reading) return;
      reading = true;
      if (!chatSubmitting.current) await checkDesktop();
      reading = false;
      if (!stopped && !document.hidden)
        timer = window.setTimeout(check, targetsDesktop || desktopMenuOpen ? 3000 : 12000);
    };
    void check();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      desktopRevision.current++;
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [desktopOnline, targetsDesktop, desktopMenuOpen, checkDesktop]);
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.storageArea !== localStorage || (e.key && !e.key.startsWith('doubao.desktop.'))) return;
      const mode = localStorage.getItem('doubao.desktop.mode');
      setDesktopMode(mode==='chat'||mode==='group'?mode:'work');
      setDesktopOtherOnly(localStorage.getItem('doubao.desktop.otherOnly')!=='false');
      setDesktopModels({work:localStorage.getItem('doubao.desktop.model.work')||'',chat:localStorage.getItem('doubao.desktop.model.chat')||''});
    };
    window.addEventListener('storage',sync);
    return () => window.removeEventListener('storage',sync);
  }, []);
  const desktopWarning = desktopCheck && desktopBlock(desktopCheck, desktopOtherOnly, isEn);
  const directDesktop = targetsDesktop && explicitRecipients.length === 1;
  const desktopRecipient = activeMembers.find(m=>isDesktopMember(m.id)&&explicitRecipients.includes(m.id));
  const desktopNeedsWork=explicitRecipients.some(id=>isDesktopMember(id) &&
    (connectedAgents.find(a=>a.id===id)?.relayProfile?.mode ?? desktopMode)!=='work');
  const emptyDesktop = directDesktop && !pendingAttachments.length && desktopRecipient && !removeMention(input,desktopRecipient.name).trim();
  const allowHere = directDesktop && desktopOtherOnly && desktopCheck?.desktop==='current' &&
    !desktopBlock(desktopCheck,false,isEn) && !editMode && !pendingAttachments.length && desktopMode!=='group' &&
    desktopRecipient && desktopRecipient.presence!=='working';
  const latestDraft = useRef({input, pendingAttachments, desktopMode, desktopOtherOnly, desktopModels, editMode, selectedTargets});
  const currentDraft = {input, pendingAttachments, desktopMode, desktopOtherOnly, desktopModels, editMode, selectedTargets};
  latestDraft.current = currentDraft;

  // A typed abbreviation can match several members. Keep the other recipients
  // when deselecting one, without normalizing whitespace in the user's message.
  const removeRecipientTags = (text: string, removed: string[], keep: string[]) => {
    let body = text;
    for (const m of [...activeMembers].sort((a,b) => b.name.length - a.name.length)) {
      if (removed.includes(m.id)) body = removeMention(body, m.name);
    }
    for (const token of new Set(mentionTokens(body))) {
      if (token === 'all' || token === '全员' || activeMembers.some(m => removed.includes(m.id) && (m.name.toLowerCase().includes(token) || m.id.toLowerCase().includes(token)))) {
        body = removeMention(body, token);
      }
    }
    if (!body.trim()) body = '';
    const remaining = mentionedRecipients(body);
    for (const id of keep) {
      const member = activeMembers.find(m => m.id === id);
      if (member && !remaining.includes(id)) body = appendMentionTag(body, member.name);
    }
    return body;
  };

  const handlePillClick = (id: string, name: string) => {
    if (explicitRecipients.includes(id)) {
      const remaining = explicitRecipients.filter(x => x !== id);
      setSelectedTargets(remaining);
      setInput(removeRecipientTags(input, [id], remaining));
    } else {
      setSelectedTargets([...explicitRecipients, id]);
      setInput(appendMentionTag(input, name));
    }
    setMentionQuery(null);
    if (composerPanel !== 'members') focusTextareaAtEnd();
  };

  const allTargetsSelected =
    broadcastIds.length > 0 && broadcastIds.every(id => explicitRecipients.includes(id));

  const toggleAllTargets = () => {
    const keep = explicitRecipients.filter(id => directDesktopOnly(id));
    const body = removeRecipientTags(input, broadcastIds, keep);
    setSelectedTargets(allTargetsSelected ? keep : [...broadcastIds, ...keep]);
    setInput(allTargetsSelected ? body : '@全员 ' + body);
    setMentionQuery(null);
    if (composerPanel !== 'members') focusTextareaAtEnd();
  };

  const syncTargetsFromInputText = (prevText: string, nextText: string) => {
    if ((hasMentionTag(prevText, '全员') || hasMentionTag(prevText, 'all')) && !hasMentionTag(nextText, '全员') && !hasMentionTag(nextText, 'all')) {
      setSelectedTargets([]);
      return;
    }
    if (hasMentionTag(nextText, '全员') || hasMentionTag(nextText, 'all')) {
      setSelectedTargets(mentionedRecipients(nextText));
      return;
    }
    const removedIds: string[] = [];
    for (const m of activeMembers) {
      if (hasMentionTag(prevText, m.name) && !hasMentionTag(nextText, m.name)) {
        removedIds.push(m.id);
      }
    }
    const added = activeMembers.filter(m => hasMentionTag(nextText, m.name) && !hasMentionTag(prevText, m.name));
    if (removedIds.length || added.length) {
      setSelectedTargets(prev => Array.from(new Set([...prev.filter(id => !removedIds.includes(id)), ...added.map(m => m.id)])));
    }
  };

  const commitRoomRename = async () => {
    const id = renamingRoomId;
    const title = roomTitleDraft.trim();
    setRenamingRoomId(null);
    if (!id || !title || title === runs.find((r) => r.id === id)?.title) return;
    try {
      const { run } = await api.renameRun(id, title);
      setRuns((prev) => prev.map((r) => (r.id === run.id ? run : r)));
      setActiveRun((prev) => (prev?.id === run.id ? run : prev));
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    }
  };

  // ---- Paid-call guard: runs are real by default, so the first paid call in a room, a higher
  // auto-relay limit, or a real workflow run asks once before spending subscription quota / API money.
  const paidMemberInfo = (id: string): { name: string; billing: 'api' | 'subscription' } | null => {
    const p = configuredProviders.find((x) => x.id === id);
    if (!p || p.forceMock) return null;
    return {
      name: p.shortName,
      billing: p.connectionType && p.connectionType !== 'cli' ? 'api' : 'subscription',
    };
  };

  const readPaidAck = (): Record<string, PaidAck> => {
    try {
      return JSON.parse(localStorage.getItem('ag_paid_ack') || '{}');
    } catch {
      return {};
    }
  };

  const writePaidAck = (roomId: string, ack: PaidAck) => {
    const all = readPaidAck();
    all[roomId] = ack;
    localStorage.setItem('ag_paid_ack', JSON.stringify(all));
  };

  const relayLevel = (rounds: number) => (rounds === -1 ? Number.POSITIVE_INFINITY : Math.max(0, rounds));

  const quoteDrafts = useRef(new WeakMap<ChatAttachment, QuoteDraft>());
  const beginQuote = (msg: ChatMessage, sender: string, selection?: string, instruction?: string) => {
    const label = selection ? tr('选段 · ', 'Excerpt · ') : tr('引用 · ', 'Quote · ');
    const clipped = (selection ?? msg.content).trim().length > 12000;
    const file = makeQuote(msg, label + sender + (clipped ? tr('（已截取）', ' (excerpt)') : ''), selection);
    const oldQuote = pendingAttachments.find(isQuote);
    const draft = quoteDraft(input, oldQuote && quoteDrafts.current.get(oldQuote), instruction);
    if (instruction) quoteDrafts.current.set(file, draft);
    if (draft.after !== input) setInput(draft.after);
    setPendingAttachments(prev => replaceQuote(prev, file));
    setComposerPanel(null);
    setAttachMenuMode('closed');
    focusMainComposer();
  };

  const quoteAction = (msg: ChatMessage, sender: string) => {
    if (msg.retracted || msg.status === 'streaming' || !msg.content.trim()) return null;
    const label = tr('引用回复', 'Quote reply');
    return <button type="button" className="chat-quote-action" title={label} aria-label={label}
      onClick={() => beginQuote(msg, sender)}><ReplyIcon size={15} /></button>;
  };

  const dispatchMessage = async (
    mode: 'chat' | 'workflow',
    overrideContent?: string,
    dryRun = false,
    paidConfirmed = false,
    workflowRequest?: WorkflowRunRequest,
    interrupt = false,
    currentDesktopOnce = false,
  ) => {
    if (workflowRequest && workflowRequest.roomId !== activeRoomId.current) return;
    const text = workflowRequest?.text ?? (overrideContent !== undefined ? overrideContent : input).trim();
    const attachmentsToSend = workflowRequest?.attachments ?? (overrideContent !== undefined ? [] : pendingAttachments);
    if (!text && attachmentsToSend.length === 0) return;
    const quote = attachmentsToSend.find(isQuote);
    if (quote && !quoteSource(quote, activeRun?.messages ?? [])) {
      flash(tr('原消息已不可用，请先移除引用', 'Remove the unavailable quote before sending'));
      return;
    }
    if (quote && !text && attachmentsToSend.length === 1) {
      focusMainComposer();
      flash(tr('请写下你想追问的内容', 'Write your follow-up first'));
      return;
    }
    const workflowToRun = workflowRequest?.workflow ?? workflow;
    const workspace = workflowRequest?.repoPath ?? repoPath;

    const mentioned = mode === 'chat' ? mentionedRecipients(text) : [];
    const resolvedTargets = mode === 'chat'
      ? chatTargets(mentioned, selectedTargets, impliedTargets?.ids)
      : [...selectedTargets];

    if (mode === 'chat' && resolvedTargets.length === 0) {
      if (activeMemberIds.length === 0) {
        flash('当前还没有已接入的成员，请先添加成员或在模型池配置订阅 / API');
        setShowInvite(true);
      } else {
        closeAllComposerPopovers();
        setComposerPanel('members');
        flash(tr('请选择接收人，消息尚未发送', 'Choose recipients. Message not sent.'));
      }
      return;
    }

    if(resolvedTargets.some(isClientMember) && (resolvedTargets.length!==1 || attachmentsToSend.some(a=>!a.textContent?.trim()) || editMode || mode!=='chat')){
      flash(tr('该成员仅支持单独 @、文本和可提取文字的文件，已保留输入。','Mention one desktop client with text only. Draft kept.'));
      return;
    }
    if (currentDesktopOnce && (!allowHere || mode!=='chat' || overrideContent!==undefined || dryRun ||
        resolvedTargets.length!==1 || !isDesktopMember(resolvedTargets[0]))) return;
    if (mode === 'chat' && !dryRun && resolvedTargets.some(isDesktopMember)) {
      if (attachmentsToSend.some(a=>!a.textContent?.trim()) && desktopNeedsWork) {
        flash(tr('请选择豆包工作模式后再发送附件','Choose Doubao Work mode to send attachments'));
        return;
      }
      if (!attachmentsToSend.length && desktopRecipient && !removeMention(text,desktopRecipient.name).trim()) {
        flash(tr('请在 @ 后输入消息','Enter a message after the mention'));
        focusMainComposer();
        return;
      }
      let status = await checkDesktop();
      if(activeRoomId.current!==activeRun?.id)return;
      if(!currentDesktopOnce && overrideContent===undefined && status.desktop==='other' && status.editor==='minimized'){
        status=await restoreForSend(status,isEn);
        if(activeRoomId.current!==activeRun?.id)return;
        acceptDesktopStatus(status);
      }
      if (activeRoomId.current !== activeRun?.id) return;
      if (currentDesktopOnce && status.desktop!=='current') {
        flash(tr('桌面位置已变化，请重新确认','Desktop changed. Review before sending.'));
        return;
      }
      const reason = desktopBlock(status, desktopOtherOnly && !currentDesktopOnce, isEn);
      if (reason) {
        if (overrideContent === undefined && targetsDesktop) {
          acceptDesktopStatus(status);
          focusMainComposer();
        } else flash(reason);
        return;
      }
      const latest = latestDraft.current;
      if (overrideContent === undefined && (latest.input !== input || latest.pendingAttachments !== pendingAttachments ||
          latest.desktopMode !== desktopMode || latest.desktopOtherOnly !== desktopOtherOnly ||
          latest.desktopModels !== desktopModels || latest.editMode !== editMode ||
          latest.selectedTargets.join() !== selectedTargets.join())) {
        flash(tr('检查期间内容或设置发生变化，请确认后重新发送', 'Draft or settings changed. Check before sending again.'));
        return;
      }
    }

    if (mentioned.length) setSelectedTargets(mentioned);
    const runExecMode = dryRun ? 'mock' : 'real';

    // Which paid members would this call wake?
    const relayRounds = mode === 'chat' ? autoRelayRounds : 0;
    const callIds =
      mode === 'chat'
        ? resolvedTargets
        : Array.from(
            new Set((workflowToRun?.nodes || []).filter((n) => n.enabled !== false && n.providerId).map((n) => n.providerId)),
          );
    const paid = dryRun
      ? []
      : callIds.flatMap((id) => {
          const info = paidMemberInfo(id);
          return info ? [{ id, ...info }] : [];
        });
    if (paid.length > 0 && !paidConfirmed) {
      const ack = activeRun ? readPaidAck()[activeRun.id] : undefined;
      const needs =
        !ack ||
        (mode === 'workflow' && !ack.workflow) ||
        (mode === 'chat' && relayLevel(relayRounds) > relayLevel(ack.relay));
      if (needs) {
        setPaidGuard({
          interrupt,
          mode,
          overrideContent,
          dryRun,
          workflowRequest,
          members: paid,
          relayRounds,
          workflowSteps: mode === 'workflow' ? (workflowToRun?.nodes || []).filter((n) => n.enabled !== false).length : 0,
          firstInRoom: !ack,
        });
        return;
      }
    }

    let roomId = activeRun?.id;
    if (!roomId) {
      try {
        const { run } = await api.createRun({
          title: tr('新协作会话', 'New Session'),
          repoPath: workspace,
          executionMode: runExecMode,
          startWorkflow: false,
        });
        setRuns((prev) => [run, ...prev]);
        setActiveRun(run);
        roomId = run.id;
        writeDraft(draftKey, '');
        activeRoomId.current = roomId;
      } catch (err) {
        flash(err instanceof Error ? err.message : tr('创建协作会话失败', 'Failed to create room'));
        return;
      }
    }

    // what to put back if sending fails (only what came from the composer)
    const draft = overrideContent === undefined ? { input, attachments: pendingAttachments, targets: selectedTargets } : null;
    setComposerPanel(null);
    setExpandedDraft(false);
    setInput('');
    setSelectedTargets([]);
    setPendingAttachments([]);
    setMentionQuery(null);
    setSlashQuery(null);
    try {
      const { run } = await api.sendChat(roomId, {
        interrupt: interrupt || undefined,
        content: text,
        attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
        desktopMode, desktopOtherOnly: currentDesktopOnce ? false : desktopOtherOnly,
        desktopModel:desktopModels[desktopMode==='work'?'work':'chat'],
        targetProviderIds: resolvedTargets,
        mode,
        executionMode: runExecMode,
        repoPath: workspace,
        workflow: workflowRequest?.workflow,
        autoRelayMaxRounds: mode === 'chat' ? autoRelayRounds : 0,
        publicFollowUp: mode === 'chat' && conversationMode === 'free' && publicFollowUp,
        conversationMode: mode === 'chat' ? conversationMode : undefined,
        editMode: mode === 'chat' ? editMode : undefined,
      });
      // the user may have switched rooms while this was on its way: update the list, not the view
      if (activeRoomId.current === roomId) setActiveRun(run);
      else setRuns((prev) => prev.map((r) => (r.id === run.id ? run : r)));
      if (mode === 'workflow') {
        lastRoomStatusRef.current[roomId] = run.status;
        flash(
          dryRun
            ? tr(`🧪 已开始演练工作流「${workflowToRun?.name || '当前工作流'}」`, `🧪 Dry-run started for "${workflowToRun?.name || 'Workflow'}"`)
            : tr(`🚀 已启动工作流「${workflowToRun?.name || '当前工作流'}」`, `🚀 Workflow "${workflowToRun?.name || 'Workflow'}" started`),
        );
      }
      if (paidConfirmed && paid.length > 0) {
        const prev = readPaidAck()[roomId];
        writePaidAck(roomId, {
          relay:
            mode === 'chat' && relayLevel(relayRounds) > relayLevel(prev?.relay ?? 0)
              ? relayRounds
              : prev?.relay ?? 0,
          workflow: Boolean(prev?.workflow) || mode === 'workflow',
        });
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
      // give the message back, unless the user has already started typing something else
      if (draft && activeRoomId.current === roomId) {
        if (expandedDraft && !textareaRef.current?.value) setExpandedDraft(true);
        setInput((cur) => (cur.trim() ? cur : draft.input));
        setPendingAttachments((cur) => (cur.length ? cur : draft.attachments));
        setSelectedTargets((cur) => (cur.length ? cur : draft.targets));
      }
    }
  };

  const handleSend = async (...args: Parameters<typeof dispatchMessage>) => {
    const [mode, override] = args;
    const fromComposer = override === undefined && !args[4];
    if (fromComposer && uploadingFiles) {
      flash(tr('附件上传完成后再发送', 'Wait for attachments to finish uploading'));
      return;
    }
    if (mode !== 'chat' || !fromComposer) return dispatchMessage(...args);
    if (chatSubmitting.current || (!input.trim() && !pendingAttachments.length)) return;
    chatSubmitting.current = true;
    setSendLaunching(true);
    try {
      await dispatchMessage(...args);
    } finally {
      chatSubmitting.current = false;
      setSendLaunching(false);
    }
  };

  const checkAndRunWorkflow = async (request: WorkflowRunRequest) => {
    if (preflightBusy) {
      flash(tr('正在运行前检查，请稍候…', 'Pre-run check in progress…'));
      return;
    }
    setPendingWorkflowRun(null);
    const report = await runWorkflowPreflight(false, request);
    if (report === undefined || !isCurrentWorkflow(request)) return;
    if (!report || report.level === 'error') {
      setPendingWorkflowRun(request);
      openWorkflowCanvas();
      flash(
        tr(
          '运行前检查发现阻塞问题，已在右侧面板展示详情（修复或点「依然运行」）',
          'Pre-run check found issues — inspect on the right or click Run anyway',
        ),
      );
      return;
    }
    if (report.level === 'ok') dismissWorkflowPreflight();
    await handleSend('workflow', undefined, false, false, request);
  };

  const handleRunWorkflow = async (promptText?: string, dryRun = false) => {
    if (templateApplyPromiseRef.current) {
      await templateApplyPromiseRef.current.catch(() => undefined);
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
    }
    const activeWf = latestWorkflowRef.current;
    if (!activeWf) {
      flash(tr('当前尚未加载工作流模板', 'No active workflow loaded'));
      return;
    }
    if (preflightBusy) {
      flash(tr('正在检查工作流配置，请稍候…', 'Checking workflow configuration…'));
      return;
    }
    const text = (promptText ?? input).trim();
    const attachments = pendingAttachments;
    if (!text && attachments.length === 0) {
      focusMainComposer();
      flash(tr('请先在输入框填写任务内容或添加附件，再点击「开始运行」', 'Enter a task or attach files first, then click Run'));
      return;
    }
    const request = { workflow: activeWf, roomId: activeRoomId.current, repoPath, text, attachments };
    if (dryRun) {
      await handleSend('workflow', undefined, true, false, request);
    } else {
      await checkAndRunWorkflow(request);
    }
  };

  const closeWorkflowPreflight = () => {
    dismissWorkflowPreflight();
    setPendingWorkflowRun(null);
  };

  const continueWorkflowRun = () => {
    if (!pendingWorkflowRun || !workflowCanvas || !runPendingOnCanvas || preflightBusy) return;
    const request = { ...pendingWorkflowRun, ...workflowCanvas };
    if (!workflowPreflight) {
      void checkAndRunWorkflow(request);
      return;
    }
    closeWorkflowPreflight();
    void handleSend('workflow', undefined, false, false, request);
  };

  const handleApproval = async (payload: ApprovalPayload) => {
    if (!activeRun || approvalBusy) return;
    setApprovalBusy(true);
    try {
      const { run } = await api.submitApproval(activeRun.id, {
        ...payload, feedback: payload.feedback?.trim() ?? '', nodeId: payload.nodeId ?? approvalGateId ?? undefined,
      });
      setActiveRun(current => current?.id === run.id ? run : current);
      setInlineFeedback('');
    } catch (err) {
      if (reviewKey === approvalKey) throw err;
      flash(err instanceof Error ? err.message : String(err));
    } finally {
      setApprovalBusy(false);
    }
  };

  const handleRerunFromNode = async (nodeId: string) => {
    if (!activeRun) return;
    try {
      const { run } = await api.rerunFromNode(activeRun.id, nodeId);
      setActiveRun(run);
      flash('已从该板块重跑');
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    }
  };

  /** Retract one of your messages (and what it started); with `edit`, put it back in the input box. */
  const handleRetract = async (msg: ChatMessage, edit: boolean) => {
    if (!activeRun) return;
    const replies = activeRun.messages.filter((m) => m.replyTo === msg.id);
    const changed = replies.filter((m) => m.worktree?.status === 'collab').length;
    const ask = changed
      ? tr(
          `撤回这条消息？它引出的 ${replies.length} 条回复会停掉并被忽略，其中 ${changed} 条改过的文件会从协作分支撤回。`,
          `Retract this message? Its ${replies.length} replies stop and are ignored; ${changed} of them have file changes that leave the collaboration branch.`,
        )
      : tr(`撤回这条消息？它引出的 ${replies.length} 条回复会停掉，后面的成员不会再看到它们。`, `Retract this message? Its ${replies.length} replies stop and later members will not see them.`);
    if (!window.confirm(ask)) return;
    try {
      const { run } = await api.retractMessage(activeRun.id, msg.id);
      if (activeRoomId.current === run.id) setActiveRun(run);
      if (edit) {
        setInput(msg.content);
        if (msg.attachments?.length) flash(tr('附件没有放回输入框，需要的话请重新添加', 'Attachments were not put back; add them again if needed'));
        textareaRef.current?.focus();
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAbort = async () => {
    if (!activeRun) return;
    const { run } = await api.abortRun(activeRun.id);
    setActiveRun(run);
  };

  // Paint immediately, but serialize writes so a fast undo cannot be overwritten by a slow save.
  const persistHistory = async (next: typeof history, message?: string) => {
    const value = next.present;
    if (!value || next === historyRef.current) return value ?? undefined;
    const epoch = workflowEpoch.current;
    historyRef.current = next;
    renderHistory(next);
    const write = workflowWrites.current.then(async () => {
      if (epoch !== workflowEpoch.current) return;
      try {
        const res = await api.saveWorkflow(value);
        if (epoch !== workflowEpoch.current) return;
        confirmedHistory.current = { ...next, present: res.workflow };
        if (res.templates) setWorkflowTemplates(res.templates);
        if (historyRef.current !== next) return;
        historyRef.current = confirmedHistory.current;
        renderHistory(historyRef.current);
        if (message) flash(message);
        return res.workflow;
      } catch (err) {
        if (epoch !== workflowEpoch.current || historyRef.current !== next) return;
        historyRef.current = confirmedHistory.current;
        renderHistory(historyRef.current);
        flash(tr('保存失败，已恢复上次保存的画布', 'Save failed. Restored the last saved canvas.') +
          ' · ' + (err instanceof Error ? err.message : String(err)));
      }
    });
    workflowWrites.current = write.then(() => undefined, () => undefined);
    return write;
  };
  const saveWorkflowOptimistic = (value: WorkflowDefinition, message?: string) =>
    persistHistory(editHistory(historyRef.current, value), message);
  const onCanvasHistory = (action: HistoryAction) => {
    void persistHistory(moveHistory(historyRef.current, action),
      action === 'undo' ? tr('已撤销', 'Undone') : tr('已重做', 'Redone'));
  };

  const saveWorkflowNode = (updatedNode: WorkflowNodeConfig) => {
    if (!workflow) return;
    const nextWf: WorkflowDefinition = {
      ...workflow,
      nodes: workflow.nodes.map((n) => (n.id === updatedNode.id ? updatedNode : n)),
    };
    return saveWorkflowOptimistic(nextWf, `已更新「${updatedNode.title}」`);
  };

  const handleSaveNode = async (updatedNode: WorkflowNodeConfig) => {
    await saveWorkflowNode(updatedNode);
  };

  const announcePreflightResult = (report: PreflightReport | null | undefined, fromFix = false) => {
    if (!report) return;
    if (report.level === 'ok') {
      flash(
        tr(
          `✅ 检查全部通过！${report.nodes.length} 个步骤已就绪${pendingWorkflowRun ? '，可点「立即继续运行」' : ''}`,
          `✅ All ${report.nodes.length} steps passed preflight and are ready to run`,
        ),
      );
    } else if (fromFix && report.level === 'warn') {
      flash(
        tr(
          '✅ 阻塞问题已解决（剩余项为提醒），现在可点「继续运行」启动工作流',
          '✅ Blocking issues resolved — click Continue to start the workflow',
        ),
      );
    }
  };

  const handleSetWorkflowFallback = async (id: string, memberId: string) => {
    const node = workflow?.nodes.find((item) => item.id === id);
    if (!node || !workflowCanvas || preflightBusy) return;
    const saved = await saveWorkflowNode({ ...node, fallbackProviderId: memberId });
    if (saved) {
      setPendingWorkflowRun((prev) => (prev ? { ...prev, workflow: saved } : prev));
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      const rep = await runWorkflowPreflight(false, { ...workflowCanvas, workflow: saved });
      announcePreflightResult(rep, true);
    }
  };

  const handleReplaceWorkflowMember = async (id: string, memberId: string) => {
    const node = workflow?.nodes.find((item) => item.id === id);
    if (!node || !workflowCanvas || preflightBusy) return;
    const saved = await saveWorkflowNode({ ...node, providerId: memberId });
    if (saved) {
      setPendingWorkflowRun((prev) => (prev ? { ...prev, workflow: saved } : prev));
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      const rep = await runWorkflowPreflight(false, { ...workflowCanvas, workflow: saved });
      announcePreflightResult(rep, true);
    }
  };

  const persistRepoPath = async (clean: string) => {
    if (!activeRun && clean !== repoPath) {
      const nextKey = 'draft:' + clean;
      if (input || pendingAttachments.length || selectedTargets.length) {
        roomDrafts.current.set(draftKey, { text: input, targets: selectedTargets, files: pendingAttachments });
      }
      const saved = roomDrafts.current.get(nextKey);
      roomDrafts.current.delete(nextKey);
      setInput(saved?.text ?? readDraft(nextKey));
      setSelectedTargets(saved?.targets.filter(id => activeMemberIds.includes(id)) ?? []);
      setPendingAttachments(saved?.files ?? []);
    }
    setRepoPath(clean);
    setPendingWorkflowRun((prev) => (prev ? { ...prev, repoPath: clean } : prev));
    const roomId = activeRoomId.current;
    if (roomId) {
      try {
        const { run } = await api.updateRunRepoPath(roomId, clean);
        setRuns((prev) => prev.map((r) => (r.id === run.id ? run : r)));
        setActiveRun((prev) => (prev?.id === run.id ? run : prev));
      } catch {
        // local state already updated; ignore transient save errors
      }
    }
  };

  const handleFixWorkflowRepoPath = async (nextPath: string) => {
    const clean = nextPath.trim();
    if (!clean) return;
    await persistRepoPath(clean);
    flash(`已切换并保存工作区目录：${clean}`);
    if (workflowCanvas) {
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      const rep = await runWorkflowPreflight(false, { ...workflowCanvas, repoPath: clean });
      announcePreflightResult(rep, true);
    }
  };

  const handlePickFolderForPreflight = async () => {
    if (!window.desktopApi?.isDesktop) return;
    const picked = await window.desktopApi.pickFolder(defaultRepoPath || repoPath);
    if (picked) {
      await handleFixWorkflowRepoPath(picked);
    }
  };

  const handleSaveWorkflow = async (updatedWf: WorkflowDefinition, toastMsg?: string) => {
    await saveWorkflowOptimistic(updatedWf, toastMsg);
  };

  const latestWorkflowRef = useRef<WorkflowDefinition | null>(workflow);
  latestWorkflowRef.current = workflow;
  const templateApplyPromiseRef = useRef<Promise<void> | null>(null);

  const handleApplyWorkflowTemplate = async (templateId: string) => {
    const task = (async () => {
      const res = await api.applyWorkflowTemplate(templateId);
      latestWorkflowRef.current = res.workflow;
      setWorkflow(res.workflow);
      flash(`已切换工作流模板「${res.template.name}」`);
    })();
    templateApplyPromiseRef.current = task;
    try {
      await task;
    } finally {
      if (templateApplyPromiseRef.current === task) {
        templateApplyPromiseRef.current = null;
      }
    }
  };

  const handleAutoAssignWorkflowModels = async () => {
    if (!workflow) return;
    if (activeMemberIds.length === 0) {
      flash('当前没有在线成员可分配，请先在模型池启用或邀请外部模型');
      return;
    }
    let cursor = 0;
    const nextNodes = workflow.nodes.map((node) => {
      if (node.enabled === false) return node;
      if (node.kind === 'llm') {
        const picked = activeMemberIds[cursor % activeMemberIds.length];
        cursor += 1;
        return { ...node, providerId: picked };
      }
      if (node.kind === 'review_loop') {
        const reviewer = activeMemberIds[cursor % activeMemberIds.length];
        cursor += 1;
        const fixer =
          activeMemberIds.length > 1
            ? activeMemberIds.find((id) => id !== reviewer) || reviewer
            : reviewer;
        return { ...node, providerId: reviewer, fixProviderId: fixer };
      }
      return node;
    });
    await handleSaveWorkflow(
      { ...workflow, nodes: nextNodes },
      `已按当前 ${activeMemberIds.length} 位在线成员智能分配各步骤模型`,
    );
  };

  const wfAiGeneratorOptions = useMemo(() => {
    const agentOpts = onlineAgents.map((a) => ({
      id: a.id,
      label: `🟢 ${a.name}${a.listening ? ' · 实时监听' : ''}`,
      group: 'agent' as const,
    }));
    const apiOpts = providers
      .filter(
        (p) =>
          p.connectionType &&
          p.connectionType !== 'cli' &&
          Boolean(p.model?.trim()) &&
          (Boolean(p.apiKey?.trim()) || /127\.0\.0\.1|localhost/i.test(p.apiBaseUrl || '')),
      )
      .map((p) => ({
        id: p.id,
        label: `⚡ ${p.shortName || p.name}（API）`,
        group: 'api' as const,
      }));
    return [...agentOpts, ...apiOpts];
  }, [onlineAgents, providers]);

  const handleChangeWfAiGeneratorId = (nextId: string) => {
    setWfAiGeneratorId(nextId);
    try {
      localStorage.setItem('wf_ai_generator_id', nextId);
    } catch {
      // ignore storage quota errors
    }
  };

  const handleCancelWorkflowGenerate = () => {
    if (wfAiAbortRef.current) {
      wfAiAbortRef.current.abort();
      wfAiAbortRef.current = null;
    }
    flash('已取消等待 AI 设计，可改选「本地规则秒生」或重新生成');
  };

  const handleGenerateWorkflowFromPrompt = async (promptText: string, overrideGeneratorId?: string) => {
    const clean = promptText.trim();
    if (!clean) return;
    if (wfAiAbortRef.current) {
      wfAiAbortRef.current.abort();
    }
    const ac = new AbortController();
    wfAiAbortRef.current = ac;
    const chosenId = overrideGeneratorId ?? wfAiGeneratorId;
    try {
      const res = await api.generateWorkflow(
        {
          prompt: clean,
          currentWorkflow: workflow || undefined,
          onlineMemberIds: activeMemberIds,
          providerId: chosenId && chosenId !== 'auto' ? chosenId : undefined,
          apply: true,
        },
        ac.signal,
      );
      setWorkflow(res.workflow);
      if (res.fallbackReason) {
        flash(`${res.fallbackReason}：${res.workflow.name}`);
      } else {
        flash(`已通过「${res.generatedBy}」生成工作流：${res.workflow.name}`);
      }
    } catch (err) {
      if (ac.signal.aborted) return;
      flash(err instanceof Error ? err.message : '生成工作流失败');
    } finally {
      if (wfAiAbortRef.current === ac) {
        wfAiAbortRef.current = null;
      }
    }
  };

  const handleSaveAsWorkflowTemplate = async (
    name: string,
    description: string,
    sourceWorkflow?: WorkflowDefinition,
  ) => {
    const wfToSave = sourceWorkflow || workflow;
    if (!wfToSave) return;
    const res = await api.saveWorkflowTemplate({
      name,
      description,
      workflow: wfToSave,
    });
    setWorkflowTemplates(res.templates);
    setWorkflow(res.template.workflow);
    await api.applyWorkflowTemplate(res.template.id);
    flash(`已保存为模板「${res.template.name}」`);
  };

  /** An imported workflow becomes a new template (never replacing one); opening it backs up an unsaved canvas. */
  const handleImportWorkflow = async (imported: WorkflowDefinition, open: boolean) => {
    const taken = new Set(workflowTemplates.map((t) => t.name));
    let name = imported.name;
    for (let i = 2; taken.has(name); i++) name = `${imported.name} (${i})`;
    let backupName = '';
    if (open && workflow && !workflowTemplates.some((t) => t.id === workflow.id)) {
      backupName = `${workflow.name}（导入前备份 ${new Date().toTimeString().slice(0, 5)}）`;
      await api.saveWorkflowTemplate({ name: backupName, description: workflow.description || '', workflow });
    }
    const res = await api.saveWorkflowTemplate({
      name,
      description: imported.description || '导入的工作流',
      workflow: { ...imported, name },
    });
    setWorkflowTemplates(res.templates);
    if (open) {
      const applied = await api.applyWorkflowTemplate(res.template.id);
      setWorkflow(applied.workflow);
    }
    flash(
      `已导入「${name}」为新模板${open ? '并打开' : ''}${backupName ? `；原画布已备份为「${backupName}」` : ''}`,
    );
  };

  const handleCreateBlankCanvas = async () => {
    const takenNames = new Set(workflowTemplates.map((t) => t.name));
    let nextNum = Math.max(1, workflowTemplates.filter((t) => !t.builtin).length + 1);
    while (takenNames.has(`新建画布 ${nextNum}`)) {
      nextNum += 1;
    }
    const name = `新建画布 ${nextNum}`;
    const blankWorkflow: WorkflowDefinition = {
      id: `wf_blank_${Date.now().toString(36)}`,
      name,
      description: '从零开始的空白工作流画布，可自由添加节点与连线',
      nodes: [
        {
          id: 'user_requirement',
          title: '任务输入',
          subtitle: '输入任务目标与上下文',
          lane: 'human',
          kind: 'human_input',
          providerId: 'human',
          enabled: true,
          dependsOn: [],
          position: { x: 0, y: 0 },
        },
        {
          id: 'step_1',
          title: '步骤 1',
          subtitle: '双击或点击节点编辑提示词与模型',
          lane: 'claude',
          kind: 'llm',
          providerId: activeMemberIds[0] || '',
          enabled: true,
          dependsOn: ['user_requirement'],
          position: { x: 0, y: 1 },
          promptTemplate: `请根据任务需求完成本步处理（当前模型：{{providerName}}）：\n\n【任务需求】\n{{requirement}}`,
        },
      ],
      edges: [{ id: 'e_blank_1', source: 'user_requirement', target: 'step_1' }],
    };
    const res = await api.saveWorkflowTemplate({
      name,
      description: blankWorkflow.description,
      workflow: blankWorkflow,
    });
    setWorkflowTemplates(res.templates);
    const applied = await api.applyWorkflowTemplate(res.template.id);
    setWorkflow(applied.workflow);
    openWorkflowCanvas();
    flash(`已新建空白画布「${res.template.name}」`);
  };

  const handleDeleteWorkflowTemplate = async (templateId: string) => {
    try {
      const res = await api.deleteWorkflowTemplate(templateId);
      setWorkflowTemplates(res.templates);
      if (res.templates.length > 0 && workflow?.id === templateId) {
        await handleApplyWorkflowTemplate(res.templates[0].id);
      }
      flash('已删除自定义模板');
    } catch (err) {
      flash(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handlePickFolder = async () => {
    if (!window.desktopApi?.isDesktop) return;
    const picked = await window.desktopApi.pickFolder(repoPath);
    if (picked) {
      await persistRepoPath(picked);
      flash(`已切换并保存目录：${picked}`);
    }
  };

  const handleCopyMsg = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(prev => prev === msg.id ? '' : prev), 1400);
    } catch {
      flash(tr('复制失败，请选中文字手动复制', 'Copy failed. Select and copy the text manually.'));
    }
  };

  const handleAddMaterial = async (payload: {
    title: string;
    content: string;
    source?: 'manual' | 'file';
  }) => {
    if (!activeRun) return;
    const { run } = await api.addMaterial(activeRun.id, payload);
    setActiveRun(run);
    flash(`已共享资料「${payload.title}」`);
  };

  const handleDeleteMaterial = async (materialId: string) => {
    if (!activeRun) return;
    const { run } = await api.deleteMaterial(activeRun.id, materialId);
    setActiveRun(run);
  };

  const openWorkflowCanvas = useCallback(() => {
    setShowWorkspace(false);
    setShowProjectWorkspace(false);
    setShowSharedBrowser(false);
    setShowDesktopPilot(false);
    setShowCanvas(true);
    if (typeof window !== 'undefined' && window.innerWidth < 1180) {
      setMobileNavOpen(false);
      if (window.innerWidth > 840) setSidebarCollapsed(true);
      setCanvasWidthPx(Math.min(540, Math.max(380, Math.round(window.innerWidth * 0.52))));
    }
  }, []);

  const openProjectWorkspace = useCallback(() => {
    setShowWorkspace(false);
    setShowCanvas(false);
    setShowSharedBrowser(false);
    setShowDesktopPilot(false);
    setShowProjectWorkspace(true);
    if (typeof window !== 'undefined' && window.innerWidth < 1180) {
      setMobileNavOpen(false);
      if (window.innerWidth > 840) setSidebarCollapsed(true);
      setCanvasWidthPx(Math.min(560, Math.max(390, Math.round(window.innerWidth * 0.54))));
    }
  }, []);

  const toggleSharedBrowser = useCallback(() => {
    setShowSharedBrowser((v) => {
      const next = !v;
      if (next) {
        setShowWorkspace(false);
        setShowCanvas(false);
        setShowProjectWorkspace(false);
        setShowDesktopPilot(false);
        setCanvasFullscreen(false);
      }
      return next;
    });
  }, []);

  const toggleDesktopPilot = useCallback(() => {
    if (window.desktopApi?.skydive) {
      void window.desktopApi.skydive.openVoiceBar();
      return;
    }
    setShowDesktopPilot((v) => !v);
  }, []);

  const closeRightSplitPane = useCallback(() => {
    setShowCanvas(false);
    setShowProjectWorkspace(false);
    setShowSharedBrowser(false);
    setShowDesktopPilot(false);
    setCanvasFullscreen(false);
    setMobileNavOpen(false);
    if (window.innerWidth > 840) setSidebarCollapsed(false);
  }, []);

  const toggleSidebarSection = useCallback((key: 'workbench' | 'threads' | 'members') => {
    setSidebarSections((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('ag_sidebar_sec', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const handleStartSidebarResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizingSidebar(true);
    let latestW = sidebarWidthPx;
    const onMove = (ev: MouseEvent) => {
      const next = Math.min(320, Math.max(184, Math.round(ev.clientX)));
      latestW = next;
      setSidebarWidthPx(next);
    };
    const onUp = () => {
      setIsResizingSidebar(false);
      try {
        localStorage.setItem('ag_sidebar_w', String(latestW));
      } catch {}
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [sidebarWidthPx]);

  const handleStartCanvasResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizingCanvas(true);
    const onMove = (ev: MouseEvent) => {
      const maxW = Math.max(420, Math.round(window.innerWidth * 0.72));
      const next = Math.min(maxW, Math.max(360, window.innerWidth - ev.clientX));
      setCanvasWidthPx(next);
    };
    const onUp = () => {
      setIsResizingCanvas(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  const handleArchiveTextToKnowledge = async (title: string, content: string) => {
    const newDoc = {
      id: `doc_${Date.now().toString(36)}`,
      title: title.slice(0, 60),
      content,
      tags: ['画布产出'],
      pinned: true,
      source: 'manual' as const,
      updatedAt: new Date().toISOString(),
    };
    await handleSaveWorkbench(
      { ...workbench, knowledge: [newDoc, ...workbench.knowledge] },
      `已存入全局资料库「${newDoc.title}」`,
    );
  };

  const handleExportMarkdown = async () => {
    if (!activeRun) return;
    try {
      const md = await api.exportRunMarkdown(activeRun.id);
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeRun.title.replace(/[\\/:*?"<>|]/g, '_') || activeRun.id}.md`;
      a.click();
      URL.revokeObjectURL(url);
      flash('已导出任务报告 (.md)');
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    }
  };

  const messages = activeRun?.messages || [];
  const hasStreamingMsg = useMemo(
    () => messages.some((m) => m.role === 'assistant' && m.status === 'streaming'),
    [messages],
  );
  useEffect(() => {
    if (!hasStreamingMsg) return;
    setWakeNowTick(Date.now());
    const id = window.setInterval(() => setWakeNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasStreamingMsg]);
  const realMessages = messages.filter((m) => m.role !== 'system');

  // Who a message goes to when nobody is picked or @-mentioned:
  // the members who replied after your last message, else the only online member.
  const impliedTargets: { ids: string[]; reason: 'last' | 'only' } | null = (() => {
    if (selectedTargets.length > 0) return null;
    const lastUserIdx = realMessages.map((m) => m.role).lastIndexOf('user');
    if (lastUserIdx >= 0) {
      const repliers = realMessages
        .slice(lastUserIdx + 1)
        .filter((m) => m.role === 'assistant' && activeMemberIds.includes(m.senderId))
        .map((m) => m.senderId);
      const ids = Array.from(new Set(repliers));
      if (ids.length > 0) return { ids, reason: 'last' };
    }
    if (activeMemberIds.length === 1) return { ids: [...activeMemberIds], reason: 'only' };
    return null;
  })();
  const recipients = chatTargets(typedRecipients, selectedTargets, impliedTargets?.ids);
  const defaultRecipient = !explicitRecipients.length && recipients.length > 0;
  const recipientNames = recipients.map(id => labelFor(id,activeMembers.find(m => m.id === id)?.name || id));
  const recipientLabel = !recipients.length
    ? tr('选择接收人', 'Choose recipients')
    : recipientNames.join(isEn ? ', ' : '、');
  const recipientTitle = recipientLabel;
  const systemNotices = messages.filter(
    (m) => m.role === 'system' && !m.content.startsWith('欢迎来到'),
  );
  const isFreshRoom = realMessages.length === 0 && systemNotices.length === 0;

  const runWorkflow = activeRun?.workflow ?? workflow;
  // Keep approval in the order of the workflow that started this run.
  const waitingGates = (runWorkflow?.nodes || []).filter((n) => activeRun?.nodes[n.id]?.status === 'waiting_approval');
  // Legacy rooms may contain orphaned waiting nodes from a different canvas.
  const isWaitingApproval = waitingGates.length > 0;
  const approvalGateId =
    waitingGates.find((g) => g.id === pickedGateId)?.id ?? waitingGates[0]?.id ?? null;
  const approvalKey = JSON.stringify([activeRun?.id, approvalGateId]);
  const notesOpen = notesKey === approvalKey;
  const inlineFeedback = approvalDrafts[approvalKey] ?? '';
  const setInlineFeedback = (value: string) => {
    setApprovalDrafts(prev => {
      const next = { ...prev };
      if (value) next[approvalKey] = value;
      else delete next[approvalKey];
      return next;
    });
  };
  const isRunning = activeRun?.status === 'running';
  const hasWorkflowActivity = Boolean(activeRun?.requirement);
  const totalConnectedCount = onlineAgents.length + readyProviders.length;
  const workingCount = activeMembers.filter((m) => m.presence === 'working').length;
  const memberQuery = memberFilter?.trim().toLowerCase();
  const visibleMembers = memberQuery ? sidebarMembers.filter(m =>
    [labelFor(m.id,m.name), m.subtitle, m.kind === 'agent' ? connectedAgents.find(a => a.id === m.id)?.modelName : providers.find(p => p.id === m.id)?.model]
      .some(value => value?.toLowerCase().includes(memberQuery))
  ) : sidebarMembers;

  // Mascot mood follows the room: approval > error > working > nobody online > listening > done > idle
  const lastRealMessage = realMessages[realMessages.length - 1];
  const rinneState: RinneState = isWaitingApproval
    ? 'approval'
    : activeRun?.status === 'failed' || lastRealMessage?.status === 'error'
      ? 'error'
      : isRunning || workingCount > 0
        ? 'working'
        : totalConnectedCount === 0
          ? 'sleep'
          : activeMembers.some((m) => m.listening)
            ? 'listening'
            : activeRun?.status === 'completed'
              ? 'done'
              : 'idle';
  const rinneMood: RinneState = rinneBusy
    ? 'working'
    : rinneTyping
      ? 'listening'
      : rinneBriefing.some((b) => b.level === 'action')
        ? 'approval'
        : rinneState;
  const rinneMissed = rinneBriefing.length + (rinneView?.state.unread || 0);
  const rinneLine = rinneBusy
    ? tr('让我看看……', 'Let me check…')
    : rinneNotice && !rinneOpen
      ? rinneNotice
      : rinneBriefing.length && !rinneOpen
      ? tr(`你不在的时候有 ${rinneBriefing.length} 件事，点我看看`, `${rinneBriefing.length} things happened while you were away — click me`)
      : rinneState === 'working' && workingCount > 0
      ? isEn
        ? `Collaborating… (${workingCount} active)`
        : `正在协作中…（${workingCount} 位成员工作中）`
      : (isEn ? RINNE_LINES_EN : RINNE_LINES)[rinneState];

  // Issue numbers: rooms in creation order, oldest = No.01
  const issueNoById = new Map(
    [...runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r, i) => [r.id, i + 1] as const),
  );
  const issueLabel = (id?: string) => `No.${String((id && issueNoById.get(id)) || runs.length + 1).padStart(2, '0')}`;

  const messageCounts = useMemo(() => new Map(runs.map(r => [
    r.id, (r.messages ?? []).reduce((count, m) => count + Number(m.role !== 'system'), 0),
  ])), [runs]);
  const threadQuery = threadFilter?.trim().toLowerCase();
  const messageMatches = useMemo(() => {
    const hits = new Map<string, { before: string; term: string; after: string }>();
    if (!threadQuery) return hits;
    for (const room of runs) {
      const messages = room.messages ?? [];
      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (m.retracted || m.role === 'system' || m.status === 'streaming') continue;
        const at = m.content.toLowerCase().indexOf(threadQuery);
        if (at < 0) continue;
        const end = at + threadQuery.length;
        const excerpt = (part: string) => part.replace(/\|[\s:|\-]+\|/g, ' ').replace(/[|*#]/g, ' ').replace(/\s+/g, ' ');
        hits.set(room.id, {
          before: (at > 8 ? '…' : '') + excerpt(m.content.slice(Math.max(0, at - 8), at)),
          term: m.content.slice(at, end),
          after: excerpt(m.content.slice(end, end + 40)),
        });
        break;
      }
    }
    return hits;
  }, [runs, threadQuery]);
  const visibleRuns = threadQuery
    ? runs.filter(r => messageMatches.has(r.id) || [r.title, issueLabel(r.id), r.repoPath].some(value => value?.toLowerCase().includes(threadQuery)))
    : runs;

  // Journal cover: each room is one issue, the active workflow's steps are its contents
  const coverIssue: CoverIssue = (() => {
    const ordered = [...runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const idx = activeRun ? ordered.findIndex((r) => r.id === activeRun.id) : -1;
    const repo = (activeRun?.repoPath || repoPath || '').replace(/[\\/]+$/, '');
    const statusLabel: Record<string, string> = isEn
      ? {
          idle: 'Ready',
          running: 'Running',
          waiting_approval: 'Needs Approval',
          completed: 'Completed',
          failed: 'Error',
          aborted: 'Stopped',
        }
      : {
          idle: '待启动',
          running: '进行中',
          waiting_approval: '等你拍板',
          completed: '已完成',
          failed: '出错',
          aborted: '已终止',
        };
    return {
      no: idx >= 0 ? idx + 1 : ordered.length + 1,
      title: tl(activeRun?.title) || tr('新协作会话', 'New Session'),
      createdAt: activeRun?.createdAt,
      workspace: repo.split(/[\\/]/).pop() || 'workspace',
      statusLabel: statusLabel[activeRun?.status || 'idle'] || tr('待启动', 'Ready'),
      messageCount: realMessages.length,
      requirement: activeRun?.requirement,
    };
  })();
  const coverSteps: CoverStep[] = (workflow?.nodes || [])
    .filter((n) => n.enabled !== false)
    .map((n) => {
      const provider = combinedProviders.find((p) => p.id === n.providerId);
      const owner = n.kind.startsWith('human_')
        ? '人工'
        : ['shell', 'condition', 'delay', 'file_read', 'file_write', 'http'].includes(n.kind)
          ? '系统'
          : provider?.shortName || provider?.name || n.providerId || '未分配';
      return { id: n.id, title: n.title.replace(/（.*?）/g, ''), owner };
    });

  const languageSwitch = (
    <div
      className="studio-lang-switch"
      style={{ '--seg-idx': locale === 'en' ? 1 : 0 } as React.CSSProperties}
      role="group"
      aria-label={tr('语言切换', 'Language Switch')}
      title={tr('切换界面语言（简体中文 / English）', 'Switch UI Language (简体中文 / English)')}
    >
      <span className="ap-seg-slider" aria-hidden="true" />
      {LOCALE_OPTIONS.map((opt) => (
        <button
          key={opt.code}
          type="button"
          className={`studio-lang-btn ${locale === opt.code ? 'active' : ''}`}
          aria-pressed={locale === opt.code}
          onClick={() => {
            if (locale !== opt.code) {
              setLocale(opt.code);
              flash(opt.code === 'en' ? 'Switched to English' : '已切换为简体中文');
            }
          }}
        >
          {opt.short}
        </button>
      ))}
    </div>
  );

  return (
    <div className="studio-app">
      {skin === 'apple' && <LiquidGlassFilters enabled />}
      {skin === 'apple' && (showAppearanceMenu || workbenchTab) && <LiquidGlassDefinitions />}
      {mobileNavOpen && <div className="mobile-nav-shade" aria-hidden="true" onClick={dismissMobileNav} />}
      {/* ===== Left Collapsible, Resizable, Unified-Scroll Sidebar ===== */}
      <div
        onKeyDown={e => {
          if (mobileNavOpen && e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing &&
              !(e.target instanceof HTMLInputElement)) {
            e.stopPropagation();
            dismissMobileNav();
          }
        }}
        className={`studio-sidebar-shell ${sidebarCollapsed ? 'is-collapsed' : ''} ${isResizingSidebar ? 'is-resizing' : ''}`}
        style={{ width: sidebarCollapsed && !compactLayout ? 0 : sidebarWidthPx }}
      >
      <aside inert={sidebarCollapsed} className="studio-sidebar" style={{ width: sidebarWidthPx }}>
        {mobileNavOpen && <button type="button" autoFocus className="mobile-nav-close"
          aria-label={tr('收起左侧边栏', 'Close sidebar')} onClick={dismissMobileNav}><X size={16} /></button>}
        {/* Sticky Header */}
        <div className="studio-sidebar-sticky-top">
          <div className="ef-brand-strip">
            {skin === 'graphite' && (
              <svg className="ridge-art" viewBox="0 0 240 90" preserveAspectRatio="none" aria-hidden="true">
                <circle cx="188" cy="39" r="13" fill="#ffd6a2" />
                <path fill="var(--g-far)" d="M0 62 24 52 39 55 58 47 89 62 123 49 134 51 156 36 173 49 193 53 222 33 240 38V90H0Z"/>
                <path fill="#fff1de" opacity=".72" d="m138 49 18-13 17 13-13-6-3 3-4-4zm65-3 19-13 18 5-15-1-2 4-5-2z"/>
                <path fill="var(--g-near)" d="M0 48 20 54 40 53 67 66 97 70 130 59 153 65 182 58 199 60 220 49 240 42V90H0Z"/>
                <path fill="var(--g-sky)" opacity=".7" d="M40 69h143l-33 5 13 3-30 7H75Z"/>
                <path fill="var(--g-horizon)" opacity=".6" d="M113 71h53l-18 1h-35zm-10 4h34l-4 1h-30z"/>
                <path fill="var(--g-trees)" d="M0 58Q46 66 89 79T191 71L240 58V90H0Z"/>
                {[0,8,14,23,31,35,47,53,59,66,173,181,190,202,210,215,223,232,238].map((x,i) => (
                  <path key={x} fill="var(--g-trees)" transform={`translate(${x} ${62+Math.min(x,240-x)*.25}) scale(${.46 + (i*7%5)*.14})`}
                    d="M0-26 4-16 2-17 6-9 3-10 8 0H-8l5-10-3 1 4-8-2 1Z"/>
                ))}
              </svg>
            )}
            <div className="ef-brand-left">
              <span className="ef-infinity-mark">∞</span>
              <div className="ef-brand-text">
                <span className="ef-brand-title">{BRAND.title}</span>
                <span className="ef-brand-sub">{BRAND.sub}</span>
              </div>
            </div>
            <div className="ef-brand-right">
              <span
                className={`ef-mini-wave ${workingCount > 0 || onlineAgents.some((a) => a.listening) ? 'is-active' : ''}`}
                title={workingCount > 0 ? '模型运算中' : '系统在线遥测'}
              >
                <i /><i /><i /><i />
              </span>
              <span className="ef-index-tag">{BRAND.code}</span>
            </div>
          </div>

          <div className="studio-sidebar-top">
            <button className="studio-new-thread" onClick={() => { setMobileNavOpen(false); void handleNewRoom(); }}>
              <Plus size={15} />
              <span>{activeRun && (roomDrafts.current.has('draft:' + repoPath) || readDraft('draft:' + repoPath))
                ? tr('继续新会话草稿', 'Resume draft')
                : tr('新建协作会话', 'New Session')}</span>
            </button>
          </div>
        </div>

        {/* Single Unified Smooth Scroll Body (No fighting nested scrollbars!) */}
        <div className="studio-sidebar-scroll">
          {isSimpleMode ? (
            <section className="sb-section">
              <div className="studio-workbench-nav">
                <button
                  type="button"
                  className={`wb-nav-btn ${showCanvas ? 'active' : ''}`}
                  onClick={() => {
                    if (showCanvas) closeRightSplitPane();
                    else openWorkflowCanvas();
                  }}
                  title={tr('打开步骤式快捷工作流', 'Open simple step workflow')}
                >
                  <Layers size={13} />
                  <span className="wb-nav-label">{tr('快捷工作流', 'Step Workflow')}</span>
                  <span className="wb-nav-count">
                    {workflow
                      ? isEn
                        ? `${workflow.nodes.length} steps`
                        : `${workflow.nodes.length}步`
                      : tr('步骤', 'Steps')}
                  </span>
                </button>
              </div>
            </section>
          ) : (
          /* Accordion 1: Workbench (expands to 01-06 list, collapses to sleek 6-icon quick dock) */
          <section className="sb-section">
            <div className="sb-section-head">
              <button
                type="button"
                className="sb-section-toggle"
                aria-expanded={sidebarSections.workbench}
                onClick={() => toggleSidebarSection('workbench')}
                title={
                  sidebarSections.workbench
                    ? tr('折叠为单行快捷图标栏', 'Collapse to compact icon dock')
                    : tr('展开工作台导航列表', 'Expand workbench menu')
                }
              >
                <span className={`sb-section-chev ${sidebarSections.workbench ? 'is-open' : ''}`}>
                  <ChevronRight size={12} />
                </span>
                <span>{tr('工作台', 'Workbench')}</span>
              </button>
            </div>

            {sidebarSections.workbench ? (
              <div className="studio-workbench-nav">
                <button
                  type="button"
                  className={`wb-nav-btn ${showProjectWorkspace ? 'active' : ''}`}
                  onClick={() => {
                    if (showProjectWorkspace) closeRightSplitPane();
                    else openProjectWorkspace();
                  }}
                  title={tr(
                    '打开本地项目工作区（浏览文件树、查看/编辑代码、Git Diff 与一键引用到对话）',
                    'Open local workspace (files, code editor, Git diff & cite to chat)',
                  )}
                >
                  <span className="wb-nav-idx">01</span>
                  {skin === 'graphite' ? <span className="graphite-folder" aria-hidden="true"><i /><i /></span> : <FolderOpen size={13} />}
                  <span className="wb-nav-label">{tr('工作区', 'Workspace')}</span>
                  <span className="wb-nav-count workspace-name" title={repoPath}>
                    {repoPath.split(/[/\\]/).filter(Boolean).pop() || tr('目录', 'Dir')}
                  </span>
                </button>
                <button
                  type="button"
                  className={`wb-nav-btn ${showCanvas ? 'active' : ''}`}
                  onClick={() => {
                    if (showCanvas) closeRightSplitPane();
                    else openWorkflowCanvas();
                  }}
                  title={tr(
                    '以分屏画布形式可视化编排工作流模板与实时产出',
                    'Visual split-pane workflow canvas and live artifacts',
                  )}
                >
                  <span className="wb-nav-idx">02</span>
                  <Layers size={13} />
                  <span className="wb-nav-label">{tr('工作流画布', 'Workflow Canvas')}</span>
                  <span className="wb-nav-count">
                    {workflow
                      ? isEn
                        ? `${workflow.nodes.length} steps`
                        : `${workflow.nodes.length}步`
                      : tr('画布', 'Canvas')}
                  </span>
                </button>
                <button
                  type="button"
                  className={`wb-nav-btn ${workbenchTab === 'extensions' || workbenchTab === 'installed' ? 'active' : ''}`}
                  onClick={() => setWorkbenchTab('extensions')}
                  title={tr(
                    '浏览和管理插件、Skill 与 MCP 服务',
                    'Browse and manage plugins, skills, and MCP servers',
                  )}
                >
                  <span className="wb-nav-idx">03</span>
                  <Blocks size={13} />
                  <span className="wb-nav-label">{tr('扩展中心', 'Extensions')}</span>
                  <span className="wb-nav-count">
                    {workbench.skills.length + workbench.plugins.length}
                  </span>
                </button>
                <button
                  type="button"
                  className={`wb-nav-btn ${workbenchTab === 'knowledge' ? 'active' : ''}`}
                  onClick={() => setWorkbenchTab('knowledge')}
                  title={tr(
                    '跨会话共享的项目规范与全局参考资料库',
                    'Shared project conventions & global knowledge base',
                  )}
                >
                  <span className="wb-nav-idx">05</span>
                  <BookOpen size={13} />
                  <span className="wb-nav-label">{tr('全局资料库', 'Knowledge Base')}</span>
                  <span className="wb-nav-count">
                    {workbench.knowledge.filter((k) => k.pinned).length}
                  </span>
                </button>
                <button
                  type="button"
                  className={`wb-nav-btn ${workbenchTab === 'automation' ? 'active' : ''}`}
                  onClick={() => setWorkbenchTab('automation')}
                  title={tr(
                    '协作快捷模板与本地定时自动化任务',
                    'Quick prompt templates & local scheduled automations',
                  )}
                >
                  <span className="wb-nav-idx">06</span>
                  <Clock size={13} />
                  <span className="wb-nav-label">{tr('模板与定时', 'Templates & Cron')}</span>
                  <span className="wb-nav-count">
                    {workbench.schedules.some((s) => s.enabled)
                      ? isEn
                        ? `${workbench.schedules.filter((s) => s.enabled).length} active`
                        : `${workbench.schedules.filter((s) => s.enabled).length}运行`
                      : workbench.templates.length}
                  </span>
                </button>
              </div>
            ) : (
              <div className="wb-compact-dock">
                <button
                  type="button"
                  className={`wb-dock-btn ${showProjectWorkspace ? 'active' : ''}`}
                  title={`01 ${tr('工作区', 'Workspace')} (${repoPath.split(/[/\\]/).filter(Boolean).pop() || tr('目录', 'Dir')})`}
                  onClick={() => (showProjectWorkspace ? closeRightSplitPane() : openProjectWorkspace())}
                >
                  <FolderOpen size={14} />
                </button>
                <button
                  type="button"
                  className={`wb-dock-btn ${showCanvas ? 'active' : ''}`}
                  title={`02 ${tr('工作流画布', 'Workflow Canvas')}`}
                  onClick={() => (showCanvas ? closeRightSplitPane() : openWorkflowCanvas())}
                >
                  <Layers size={14} />
                </button>
                <button
                  type="button"
                  className={`wb-dock-btn ${workbenchTab === 'extensions' || workbenchTab === 'installed' ? 'active' : ''}`}
                  title={tr('扩展中心', 'Extensions')}
                  onClick={() => setWorkbenchTab('extensions')}
                >
                  <Blocks size={14} />
                </button>
                <button
                  type="button"
                  className={`wb-dock-btn ${workbenchTab === 'knowledge' ? 'active' : ''}`}
                  title={`05 ${tr('全局资料库', 'Knowledge Base')}`}
                  onClick={() => setWorkbenchTab('knowledge')}
                >
                  <BookOpen size={14} />
                </button>
                <button
                  type="button"
                  className={`wb-dock-btn ${workbenchTab === 'automation' ? 'active' : ''}`}
                  title={`06 ${tr('模板与定时', 'Templates & Cron')}`}
                  onClick={() => setWorkbenchTab('automation')}
                >
                  <Clock size={14} />
                </button>
              </div>
            )}
          </section>
          )}

          {/* Accordion 2: Sessions / Threads */}
          <section className="sb-section">
            <div className="sb-section-head">
              <button
                type="button"
                className="sb-section-toggle"
                aria-expanded={sidebarSections.threads}
                onClick={() => toggleSidebarSection('threads')}
              >
                <span className={`sb-section-chev ${sidebarSections.threads ? 'is-open' : ''}`}>
                  <ChevronRight size={12} />
                </span>
                <span>{tr('会话', 'Sessions')}</span>
                <span className="sb-section-count">{threadQuery ? `${visibleRuns.length}/${runs.length}` : runs.length}</span>
              </button>
              <button type="button" className="mini-icon-btn" ref={searchTrigger}
                aria-expanded={sidebarSections.threads && threadFilter !== null}
                title={tr('搜索会话', 'Search sessions')}
                onClick={() => {
                  if (!sidebarSections.threads) toggleSidebarSection('threads');
                  setThreadFilter(sidebarSections.threads && threadFilter !== null ? null : threadFilter ?? '');
                }}>
                <Search size={14} />
              </button>
            </div>

            {sidebarSections.threads && (
              <div className="studio-thread-list">
                {threadFilter !== null && (
                  <div className="thread-search">
                    <input autoFocus value={threadFilter} aria-label={tr('搜索会话', 'Search sessions')}
                      placeholder={tr('标题、正文、编号或路径', 'Title, message, ID or path')}
                      onChange={e => { setRemoveRoomId(null); setThreadFilter(e.target.value); }}
                      onKeyDown={e => {
                        if (e.nativeEvent.isComposing) return;
                        if (e.key === 'Escape') {
                          setThreadFilter(null);
                          searchTrigger.current?.focus();
                        }
                      }} />
                    <button type="button" className="mini-icon-btn" title={tr('关闭搜索', 'Close search')}
                      onClick={() => { setThreadFilter(null); searchTrigger.current?.focus(); }}><X size={13} /></button>
                  </div>
                )}
                {threadQuery && !visibleRuns.length && <div className="thread-empty" role="status">
                  {tr('没有匹配的会话', 'No matching sessions')}
                </div>}
                {visibleRuns.map((room) => {
                  const hit = messageMatches.get(room.id);
                  const current = activeRun?.id === room.id;
                  const r = current && activeRun ? activeRun : room;
                  const beginRename = () => {
                    setRemoveRoomId(null);
                    setRenamingRoomId(r.id);
                    setRoomTitleDraft(r.title);
                  };
                  const count = current ? realMessages.length : messageCounts.get(r.id) ?? 0;
                  const status = {
                    idle: tr('待命', 'Idle'), running: tr('运行中', 'Running'),
                    waiting_approval: tr('待拍板', 'Approval'), completed: tr('已完成', 'Done'),
                    failed: tr('失败', 'Failed'), aborted: tr('已停止', 'Stopped'),
                  }[r.status];
                  return (
                    <div key={r.id} className={`studio-thread-item ${current ? 'active' : ''}`}>
                      {removeRoomId === r.id ? (
                        <div className="thread-confirm" role="group" aria-label={tr('确认删除会话', 'Confirm deletion')}
                          onKeyDown={e => {
                            if (e.key === 'Escape' && !deletingRoom) { e.stopPropagation(); setRemoveRoomId(null); }
                          }}>
                          <strong>{tr('删除「' + r.title + '」？', 'Delete “' + r.title + '”?')}</strong>
                          <span>{tr(count + ' 条消息及草稿将被删除，无法撤销。', count + ' messages and the draft will be permanently deleted.')}</span>
                          <div>
                            <button className="btn btn-sm" type="button" disabled={deletingRoom} autoFocus onClick={() => setRemoveRoomId(null)}>{tr('取消', 'Cancel')}</button>
                            <button className="btn btn-sm btn-danger" type="button" disabled={deletingRoom || uploadingFiles || sendLaunching || !!runningQuickPluginId}
                              onClick={() => void handleDeleteRoom(r.id)}>{tr('确认删除', 'Delete')}</button>
                          </div>
                        </div>
                      ) : renamingRoomId === r.id ? (
                        <div className="thread-editor">
                          <input className="studio-thread-rename" aria-label={tr('会话名称', 'Session title')}
                            value={roomTitleDraft} autoFocus maxLength={40}
                            onFocus={e => e.currentTarget.select()}
                            onChange={e => setRoomTitleDraft(e.target.value)}
                            onKeyDown={e => {
                              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                              if (e.key !== 'Enter' && e.key !== 'Escape') return;
                              e.preventDefault();
                              e.stopPropagation();
                              if (e.key === 'Enter' && !roomTitleDraft.trim()) return;
                              const row = e.currentTarget.closest('.studio-thread-item');
                              if (e.key === 'Escape') setRenamingRoomId(null);
                              else void commitRoomRename();
                              requestAnimationFrame(() => row?.querySelector<HTMLButtonElement>('.thread-open')?.focus());
                            }} />
                          <button type="button" className="mini-icon-btn" title={tr('保存名称', 'Save title')}
                            disabled={!roomTitleDraft.trim()} onClick={() => void commitRoomRename()}><Check size={15}/></button>
                          <button type="button" className="mini-icon-btn" title={tr('取消重命名', 'Cancel rename')}
                            onClick={() => setRenamingRoomId(null)}><X size={15}/></button>
                        </div>
                      ) : <>
                        <button type="button" className="thread-open" aria-current={current ? 'true' : undefined}
                          title={r.title} onDoubleClick={beginRename}
                          onKeyDown={e => { if (e.key === 'F2') { e.preventDefault(); beginRename(); } }}
                          onClick={() => {
                            setMobileNavOpen(false);
                            if (!current) {
                              switchRoom(r);
                            }
                          }}>
                          <span className="studio-thread-title">{r.title}</span>
                          {hit && <span className="thread-hit">{hit.before}<mark>{hit.term}</mark>{hit.after}</span>}
                          <span className="thread-info">
                            <span className="studio-thread-no">{issueLabel(r.id)}</span>
                            <span className={`thread-status is-${r.status}`}>{status}</span>
                            <span>{tr(`${count} 条消息`, `${count} msgs`)}</span>
                          </span>
                        </button>
                        <div className="thread-tools">
                          <button type="button" className="mini-icon-btn" title={tr('重命名会话 (F2)', 'Rename session (F2)')}
                            onClick={beginRename}><Pencil size={13} /></button>
                          {runs.length > 1 && <button type="button" className="mini-icon-btn thread-remove"
                            title={tr('删除会话', 'Delete session')} onClick={() => {
                              setRenamingRoomId(null);
                              setRemoveRoomId(r.id);
                            }}><Trash2 size={13} /></button>}
                        </div>
                      </>}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Accordion 3: Members / Operators */}
          <section className="sb-section">
            <div className="sb-section-head">
              <button
                type="button"
                className="sb-section-toggle"
                aria-expanded={sidebarSections.members}
                onClick={() => { setMemberFilter(null); toggleSidebarSection('members'); }}
              >
                <span className={`sb-section-chev ${sidebarSections.members ? 'is-open' : ''}`}>
                  <ChevronRight size={12} />
                </span>
                <span>{tr('成员', 'Members')}</span>
                <span className="sb-section-count">{memberQuery ? visibleMembers.length + "/" + sidebarMembers.length : sidebarMembers.length}</span>
              </button>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                  <button
                    type="button"
                    className="mini-icon-btn"
                    aria-label={tr('问题记录与连接诊断','Issue log and diagnostics')}
                    title={tr(
                      '问题记录与连接诊断',
                      'Session Logs & Connection Diagnostics',
                    )}
                    onClick={() => setShowTroubleshoot(true)}
                  >
                    <Wrench size={12} />
                  </button>
                <button
                  type="button"
                  className="mini-icon-btn"
                  ref={memberSearchTrigger}
                  aria-expanded={memberFilter !== null}
                  title={tr('搜索成员', 'Search members')}
                  onClick={() => {
                    if (!sidebarSections.members) toggleSidebarSection('members');
                    setMemberFilter(memberFilter === null ? '' : null);
                  }}
                >
                  <Search size={14} />
                </button>
              </div>
            </div>

            {!sidebarSections.members ? (
              sidebarMembers.length > 0 && (
                <div className="member-compact-strip">
                  {sidebarMembers.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`member-compact-btn ${explicitRecipients.includes(m.id) ? 'active' : ''}`}
                      title={`${labelFor(m.id,m.name)} (${m.listening ? tr('⚡ 监听待命', '⚡ Listening') : m.bridgeActive ? tr('📁 文件桥接', '📁 File-Bridge') : m.presence === 'working' ? tr('工作中', 'Working') : m.presence === 'offline' ? tr('离线', 'Offline') : m.needsWake ? tr('未监听 · 需唤醒', 'Not listening · Wake') : unverifiedWorkBuddy.has(m.id)?tr('待验证','Unverified'):tr('就绪 · 可直连', 'Ready')})`}
                      onClick={() => {
                        if (m.presence !== 'offline') mentionMemberQuick(m.id, m.name);
                        else { toggleSidebarSection('members'); setExpandedMemberId(m.id); }
                      }}
                    >
                      <MemberAvatar
                        name={m.name}
                        avatar={m.avatar}
                        color={m.color}
                        size={24}
                        radius={4}
                        status={m.presence === 'working' ? 'busy' : m.presence === 'offline' ? 'off' : m.needsWake ? 'standby' : 'on'}
                      />
                    </button>
                  ))}
                </div>
              )
            ) : (
              <>
                {memberFilter !== null && (
                  <div className="thread-search">
                    <input autoFocus value={memberFilter} aria-label={tr('搜索成员', 'Search members')}
                      placeholder={tr('成员名或模型', 'Member or model')}
                      onChange={e => setMemberFilter(e.target.value)}
                      onKeyDown={e => {
                        if (e.nativeEvent.isComposing) return;
                        if (e.key === 'Escape') { e.stopPropagation(); closeMemberSearch(); }
                      }} />
                    <button type="button" className="mini-icon-btn" title={tr('关闭成员搜索', 'Close member search')}
                      onClick={closeMemberSearch}><X size={13} /></button>
                  </div>
                )}
                <div className="studio-member-list">
                  {!visibleMembers.length ? (
                    <div className="studio-member-empty" role="status">
                      {memberQuery ? tr('没有匹配的成员', 'No matching members') : tr('点击下方“添加成员”开始', 'Choose Add member below')}
                    </div>
                  ) : (
                    visibleMembers.map((m) => {
                      const isOffline = m.presence === 'offline';
                      const isWorking = m.presence === 'working';
                      const active = !isOffline && explicitRecipients.includes(m.id);
                      const cb=providers.find(p=>p.id===m.id&&p.command==='workbuddy-bundled');
                      const lvl = m.thinkingLevel || 'default';
                      const site = m.kind !== 'agent' ? undefined
                        : m.id.startsWith('doubao-web-') ? 'doubao'
                        : m.id.startsWith('deepseek-web-') ? 'deepseek' : undefined;
                      const openMemberMenu = (clientX: number, clientY: number) => {
                        const menuW = 284;
                        const menuH = 292;
                        const x = Math.max(8, Math.min(clientX, window.innerWidth - menuW - 8));
                        const y = Math.max(8, Math.min(clientY, window.innerHeight - menuH - 8));
                        setMemberContextMenu({
                          site,
                          x,
                          y,
                          member: {
                            id: m.id,
                            name: m.name,
                            kind: m.kind,
                            presence: m.presence,
                            subtitle: m.subtitle,
                            avatar: m.avatar,
                            color: m.color,
                            listening: m.listening,
                          },
                        });
                      };
                      const web = m.kind === 'agent' ? webFeedback.states[m.id] : undefined;
                      const desktop = isDesktopMember(m.id) && !isWorking && !isOffline ? desktopBadge(desktopCheck,desktopOtherOnly,isEn) : undefined;
                      const failure=(m.kind==='provider'||/^(deskauto|botapi)-/.test(m.id)) && !isWorking && !isOffline ? failures.get(m.id) : undefined;
                      const clientMode=isClientMember(m.id)&&!isOffline&&!isWorking?m.subtitle:undefined;
                      const waitingForWorkBuddy=!isWorking&&!isOffline&&unverifiedWorkBuddy.has(m.id);
                      const statusLabel = failure || (waitingForWorkBuddy?tr('待验证','Unverified'):'') || clientMode || (desktop ? desktop.label : web ? web.label : isWorking
                        ? tr('工作中', 'Working')
                        : isOffline
                          ? tr('离线', 'Offline')
                          : m.listening
                            ? tr('监听待命', 'Listening')
                            : m.bridgeActive
                              ? tr('文件桥接', 'File-Bridge')
                              : m.needsWake
                                ? tr('需唤醒', 'Wake required')
                                : tr('就绪', 'Ready'));
                      const dotClass = failure || waitingForWorkBuddy ? 'standby' : desktop ? desktop.dot : web ? web.dot : isWorking
                        ? 'working'
                        : isOffline
                          ? 'offline'
                          : m.needsWake
                            ? 'standby'
                            : 'idle';
                      const fullLabel = labelFor(m.id,m.name);
                      const suffixAt = fullLabel.lastIndexOf(isEn?' (':'（');
                      const isExpanded = expandedMemberId === m.id;
                      const activateMember = () => {
                        if (isOffline) {
                          setExpandedMemberId(isExpanded ? null : m.id);
                          return;
                        }
                        mentionMemberQuick(m.id, m.name);
                      };
                      const usageRec = memberUsage[m.id];
                      const q = usageRec?.quota;
                      const quotaSummary = (() => {
                        if (!q) return null;
                        if (q.usedPercent !== undefined) {
                          const rem = Math.max(0, Math.min(100, 100 - q.usedPercent));
                          return {
                            text: `剩余 ${rem.toFixed(0)}%${q.resetAtLabel ? ` · ${q.resetAtLabel}` : ''}`,
                            usedPct: Math.min(100, Math.max(0, q.usedPercent)),
                            remainPct: rem,
                            source: q.balanceSource,
                          };
                        }
                        if (q.creditRemaining !== undefined) {
                          const unit = q.creditUnit || '积分';
                          const remPct =
                            q.creditTotal && q.creditTotal > 0
                              ? Math.max(0, Math.min(100, (q.creditRemaining / q.creditTotal) * 100))
                              : undefined;
                          return {
                            text: `剩余 ${q.creditRemaining.toLocaleString('en-US')} ${unit}${remPct !== undefined ? ` (${remPct.toFixed(0)}%)` : ''}`,
                            usedPct: remPct !== undefined ? 100 - remPct : undefined,
                            remainPct: remPct,
                            source: q.balanceSource,
                          };
                        }
                        if (q.callLimit && q.callLimit > 0) {
                          const rem = Math.max(0, q.callLimit - (usageRec?.calls || 0));
                          const remPct = Math.max(0, Math.min(100, (rem / q.callLimit) * 100));
                          return {
                            text: `剩余 ${rem}/${q.callLimit} 次 (${remPct.toFixed(0)}%)`,
                            usedPct: 100 - remPct,
                            remainPct: remPct,
                            source: 'local' as const,
                          };
                        }
                        if (q.tokenLimit && q.tokenLimit > 0) {
                          const rem = Math.max(0, q.tokenLimit - (usageRec?.totalTokens || 0));
                          const remPct = Math.max(0, Math.min(100, (rem / q.tokenLimit) * 100));
                          return {
                            text: `剩余 ${formatCompactTokens(rem)} tok (${remPct.toFixed(0)}%)`,
                            usedPct: 100 - remPct,
                            remainPct: remPct,
                            source: 'local' as const,
                          };
                        }
                        if (q.balanceLabel) {
                          return { text: q.balanceLabel, usedPct: undefined, remainPct: undefined, source: q.balanceSource };
                        }
                        return null;
                      })();

                      const recentMemberMsgs = isExpanded
                        ? (() => {
                            const inCurrent = (activeRun?.messages || []).filter(
                              (msg) => msg.role === 'assistant' && msg.senderId === m.id && msg.content?.trim(),
                            );
                            if (inCurrent.length > 0) return inCurrent.slice(-2).reverse();
                            const allAcross: ChatMessage[] = [];
                            for (const r of runs) {
                              for (const msg of r.messages || []) {
                                if (msg.role === 'assistant' && msg.senderId === m.id && msg.content?.trim()) {
                                  allAcross.push(msg);
                                }
                              }
                            }
                            return allAcross.slice(-2).reverse();
                          })()
                        : [];

                      return (
                        <div key={m.id} className={`studio-member-wrap ${isExpanded ? 'is-expanded' : ''}`}>
                          <div
                            role="button"
                            tabIndex={0}
                            aria-expanded={isOffline ? isExpanded : undefined}
                            className={`studio-member ${active ? 'selected' : ''} ${isExpanded ? 'is-expanded' : ''} ${isOffline ? 'is-offline' : ''} ${isWorking ? 'is-working' : ''}`}
                            onClick={activateMember}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              openMemberMenu(e.clientX, e.clientY);
                            }}
                            onKeyDown={(e) => {
                              if (e.target !== e.currentTarget) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                activateMember();
                              }
                            }}
                            title={`${labelFor(m.id,m.name)}（${desktop?.detail || web?.detail || statusLabel}）· ${isOffline ? '单击预览' : '单击 @ 点名'} · 右键快捷操作 · 点右侧更多查看设置`}
                          >
                            <MemberAvatar
                              name={m.name}
                              avatar={m.avatar}
                              color={m.color}
                              size={26}
                              radius={8}
                            />
                            <div className="studio-member-body">
                              <span className="studio-member-name" title={fullLabel}>
                                {suffixAt>0 ? <>{fullLabel.slice(0,suffixAt)}<span className="member-source-suffix">{fullLabel.slice(suffixAt)}</span></> : fullLabel}
                              </span>
                              <div className="studio-member-sub">
                                <span aria-live={web || m.kind==="provider" ? "polite" : undefined} className={`presence-text is-${dotClass}`}>
                                  <span className={`presence-dot ${dotClass}`} />
                                  {statusLabel}{active && <span className="studio-at"> @</span>}
                                  {isOffline && <ChevronDown size={12} style={{transform: isExpanded ? "rotate(180deg)" : undefined}} />}
                                </span>
                                {cb?.codeBuddyContext&&cb.codeBuddyContext!=='auto'&&!isOffline&&<span className="member-effort-tag">{cb.codeBuddyContext==='max'?tr('上限','Max'):capacityLabel(cb.codeBuddyContext)}</span>}
                                {lvl !== 'default' && !isOffline && (
                                  <span className="member-effort-tag">{getThinkingLabel(lvl)}</span>
                                )}
                              </div>
                            </div>
                            {cb&&<button type="button" className="mini-icon-btn cb-toggle"
                              aria-label={m.name+tr(' 思考强度和上下文',' Effort and context')} aria-expanded={cbMember===m.id}
                              title={tr('思考强度和上下文','Effort and context')}
                              onClick={e=>{e.stopPropagation();setCbMember(current=>current===m.id?'':m.id)}}>
                              <Settings2 size={15}/>
                            </button>}
                            {m.id===directOnlyId && !isOffline && <button type="button" className="mini-icon-btn member-view"
                              aria-label={viewLabel} title={viewLabel} disabled={viewingDesktop}
                              onClick={e=>{e.stopPropagation();void viewDoubao()}}>
                              <Monitor size={15}/>
                            </button>}
                            <button
                              type="button"
                              className="mini-icon-btn"
                              style={{ flexShrink: 0, width: 26, height: 26 }}
                              title={tr('成员菜单与设置', 'Member options')}
                              aria-label={tr(m.name + ' 的更多操作', 'Options for ' + m.name)}
                              aria-haspopup="menu"
                              aria-expanded={memberContextMenu?.member.id === m.id}
                              onClick={e => {
                                e.stopPropagation();
                                if (memberContextMenu?.member.id === m.id) return setMemberContextMenu(null);
                                const rect = e.currentTarget.getBoundingClientRect();
                                openMemberMenu(rect.right + 6, rect.top);
                              }}
                            >
                              <MoreHorizontal size={15} />
                            </button>

                          </div>

                          {cb&&cbMember===m.id&&<CodeBuddySettings key={cb.id+'-'+cb.thinkingLevel+'-'+cb.codeBuddyContext}
                            provider={cb} limits={cbLimits[cb.model||'']} loading={cbLoading} error={cbError}
                            reload={()=>setCbReload(n=>n+1)} onSaved={list=>{setProviders(list);setCbMember(current=>current===m.id?'':current);flash(tr('已保存，下条消息生效','Saved for the next message'))}}/>}
                          {isExpanded && (
                            <div ref={el => { if (el && el.dataset.revealed !== "1") { el.dataset.revealed = "1"; el.parentElement?.scrollIntoView({ block: "nearest" }); } }} className="member-quick-card">
                              <div className="mqc-meta">{web?.detail || m.subtitle}</div>
                              <div className="mqc-stats">
                                <div className="mqc-stat-row">
                                  <span className="mqc-label">
                                    {tr('累计消耗', 'Usage')}
                                    {usageRec && usageRec.totalTokens > 0 && (
                                      <span
                                        className={`mqc-src ${(usageRec.estimatedTokens || 0) === 0 ? 'is-api' : (usageRec.exactTokens || 0) === 0 ? 'is-est' : 'is-mixed'}`}
                                        title={tr(
                                          `精确 ${formatCompactTokens(usageRec.exactTokens || 0)} · 估算 ${formatCompactTokens(usageRec.estimatedTokens || 0)}`,
                                          `Exact ${formatCompactTokens(usageRec.exactTokens || 0)} · estimated ${formatCompactTokens(usageRec.estimatedTokens || 0)}`,
                                        )}
                                      >
                                        {(usageRec.estimatedTokens || 0) === 0
                                          ? tr('实际', 'exact')
                                          : (usageRec.exactTokens || 0) === 0
                                            ? tr('估算', 'est.')
                                            : tr(
                                                `含 ~${formatCompactTokens(usageRec.estimatedTokens || 0)} 估算`,
                                                `~${formatCompactTokens(usageRec.estimatedTokens || 0)} est.`,
                                              )}
                                      </span>
                                    )}
                                  </span>
                                  <span className="mqc-val">
                                    {usageRec && usageRec.totalTokens > 0
                                      ? `${(usageRec.exactTokens || 0) === 0 ? '~' : ''}${formatCompactTokens(usageRec.totalTokens)} tok · ${usageRec.calls}${tr('次', ' calls')}`
                                      : tr('暂无记录', 'No usage yet')}
                                  </span>
                                </div>
                                <div className="mqc-stat-row">
                                  <span className="mqc-label">
                                    {tr('剩余用量', 'Quota Left')}
                                    {quotaSummary?.source && (
                                      <span
                                        className={`mqc-src is-${quotaSummary.source}`}
                                        title={
                                          q?.balanceCheckedAt
                                            ? `${tr('更新于', 'Updated')} ${new Date(q.balanceCheckedAt).toLocaleString()}`
                                            : undefined
                                        }
                                      >
                                        {quotaSummary.source === 'api'
                                          ? tr('官方实时', 'live')
                                          : quotaSummary.source === 'agent'
                                            ? tr('成员上报', 'reported')
                                            : quotaSummary.source === 'manual'
                                              ? tr('手填', 'manual')
                                              : tr('本地记账', 'local tally')}
                                      </span>
                                    )}
                                  </span>
                                  <span className={`mqc-val ${quotaSummary ? 'is-accent' : 'is-muted'}`}>
                                    {quotaSummary ? quotaSummary.text : tr('未校准', 'Not set')}
                                  </span>
                                </div>
                                {quotaSummary && quotaSummary.usedPct !== undefined && quotaSummary.remainPct !== undefined && (
                                  <div className="mqc-bar-track">
                                    <div
                                      className={`mqc-bar-fill ${quotaSummary.remainPct <= 10 ? 'is-danger' : quotaSummary.remainPct <= 25 ? 'is-warn' : ''}`}
                                      style={{ width: `${Math.min(100, quotaSummary.usedPct)}%` }}
                                    />
                                  </div>
                                )}
                                {(() => {
                                  // standby cost: every empty return makes the agent's model spend a turn calling wait again
                                  const ag = connectedAgents.find((a) => a.id === m.id);
                                  if (!ag || (!ag.listening && !ag.idleWakeups && !ag.standbyAutoStoppedAt)) return null;
                                  const hours = ag.standbySince
                                    ? (Date.now() - Date.parse(ag.standbySince)) / 3600000
                                    : 0;
                                  return (
                                    <div className="mqc-stat-row">
                                      <span className="mqc-label">
                                        {tr('待命', 'Standby')}
                                        <span
                                          className="mqc-src is-est"
                                          title={tr(
                                            '每次空等返回，外部 agent 的模型都要再花一轮去重新等待；空返回越多，待命越费额度。超过 4 小时没有任务会自动结束待命。',
                                            'Each empty return costs the agent one model turn to wait again. Standby ends by itself after 4 idle hours.',
                                          )}
                                        >
                                          {tr('空返回', 'idle')} {ag.idleWakeups || 0}
                                        </span>
                                      </span>
                                      <span className="mqc-val">
                                        {ag.standbyAutoStoppedAt && !ag.listening
                                          ? tr('已自动结束', 'auto-stopped')
                                          : ag.listening
                                            ? tr(`待命中 ${hours < 1 ? `${Math.round(hours * 60)} 分钟` : `${hours.toFixed(1)} 小时`}`, `on standby ${hours.toFixed(1)}h`)
                                            : tr('未在待命', 'not on standby')}
                                      </span>
                                    </div>
                                  );
                                })()}
                              </div>

                              {recentMemberMsgs.length > 0 && (
                                <div className="mqc-msgs">
                                  <div className="mqc-msgs-head">最近发言</div>
                                  {recentMemberMsgs.map((rm) => {
                                    const snippet = rm.content
                                      .replace(/[#*`>\n]+/g, ' ')
                                      .replace(/\s+/g, ' ')
                                      .trim()
                                      .slice(0, 68);
                                    const tokCount =
                                      rm.usage?.totalTokens || estimateInlineTokens(rm.content);
                                    return (
                                      <div key={rm.id} className="mqc-msg-item">
                                        <div className="mqc-msg-top">
                                          <span>{formatTime(rm.createdAt)}</span>
                                          <span>
                                            {rm.usage && !rm.usage.estimated ? '' : '~'}
                                            {formatCompactTokens(tokCount)} tok
                                          </span>
                                        </div>
                                        <div className="mqc-msg-text">
                                          {snippet}
                                          {rm.content.length > 68 ? '…' : ''}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {!isOffline && (
                                <div className="mqc-actions">
                                  <button
                                    type="button"
                                    className="mqc-btn is-primary"
                                    style={{ flex: 1 }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      mentionMemberQuick(m.id, m.name);
                                    }}
                                  >
                                    @点名 {labelFor(m.id,m.name)}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </section>
        </div>

        {/* Sticky Footer */}
        <div className="studio-sidebar-footer member-tools">
          <button type="button" className="sidebar-ghost-btn" aria-haspopup="dialog" aria-expanded={showInvite}
            onClick={() => setShowInvite(true)}>
            <UserPlus size={15} /><span>{tr('添加成员', 'Add member')}</span>
          </button>
          <CloudAssistant key={activeRun?.id} room={activeRun?.id||""} members={activeMembers} open={showCloud} setOpen={setShowCloud}/>
          {!isSimpleMode && (
            <button type="button" className="sidebar-ghost-btn"
              title={tr('模型池（订阅 / API）', 'Model Pool (CLI / API)')} onClick={() => setShowProviders(true)}>
              <Settings2 size={15} />
            </button>
          )}
          <button type="button" className="sidebar-ghost-btn"
            title={tr('使用说明与平台规则', 'Guide & Platform Rules')} onClick={() => setGuideTab('start')}>
            <BookOpen size={15} />
          </button>
        </div>
      </aside>
      </div>
      {!sidebarCollapsed && !compactLayout && (
        <div
          className={`sidebar-split-resizer ${isResizingSidebar ? 'is-dragging' : ''}`}
          onMouseDown={handleStartSidebarResize}
          title="左右拖动调整左侧栏宽度"
        />
      )}

      {/* ===== Center Editorial Chat Workspace ===== */}
      <div
        inert={mobileNavOpen}
        className={`studio-main ${isDraggingFile ? 'is-dragover-window' : ''}`}
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            setIsDraggingFile(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDraggingFile(false);
          }
        }}
        onDrop={(e) => {
          if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
            e.preventDefault();
            setIsDraggingFile(false);
            void handleAttachFiles(e.dataTransfer.files);
          }
        }}
      >
        {isDraggingFile && (
          <div className="window-drop-overlay">
            <div className="window-drop-card">
              <Upload size={26} />
              <div className="window-drop-title">松开鼠标即可上传附件</div>
              <div className="window-drop-sub">支持图片、文档、代码或日志，自动附带到当前对话</div>
            </div>
          </div>
        )}

        {skin === 'terminal' && (
          <AmbientStage
            compact={showCanvas || showProjectWorkspace}
            reading={!isFreshRoom}
            quietBottom={!isFreshRoom && showRinne}
            eyeDocked={isFreshRoom}
            mood={
              rinneState === 'approval'
                ? 'approval'
                : rinneState === 'error'
                  ? 'error'
                  : rinneState === 'working'
                    ? 'busy'
                    : 'idle'
            }
          />
        )}

        {(isRunning || uploadingFiles || loadingWsFiles) && (
          <div className="ap-activity-bar" role="progressbar" aria-label={tr('正在处理', 'Processing')} />
        )}

        <header className="studio-topbar">
          <div className="studio-topbar-left">
            <button
              type="button"
              className={`studio-icon-btn ${!sidebarCollapsed ? '' : 'active'}`}
              title={sidebarCollapsed ? '展开左侧边栏' : '收起左侧边栏'}
              ref={menuTrigger} disabled={mobileNavOpen}
              aria-expanded={!sidebarCollapsed}
              onClick={() => compactLayout ? setMobileNavOpen(true) : setSidebarCollapsed(v => !v)}
            >
              <PanelLeft size={15} />
            </button>
            <span className="studio-thread-heading" title={activeRun?.title}>
              {activeRun?.title || tr('新会话草稿', 'New draft')}
            </span>
            {!isFreshRoom && <button type="button" className="studio-icon-btn" aria-keyshortcuts="Control+f Meta+f"
              aria-label={tr('查找消息', 'Find messages')} title={tr('查找消息与收藏 (Ctrl+F)', 'Find messages and bookmarks (Ctrl+F)')}
              onClick={() => searchRef.current?.open()}><Search size={15} /></button>}
            {!isSimpleMode && (
              <button
                type="button"
                className={`studio-repo-chip ${showProjectWorkspace ? 'active' : ''}`}
                onClick={() => {
                  if (showProjectWorkspace) {
                    closeRightSplitPane();
                  } else {
                    openProjectWorkspace();
                  }
                }}
                title={`打开 / 收起工作区：${repoPath}`}
              >
                <FolderOpen size={12} />
                <span>{repoPath.split(/[/\\]/).filter(Boolean).pop() || repoPath}</span>
              </button>
            )}
          </div>

          <div className="studio-topbar-right">
            {/* Group 0: Global Simple / Pro Mode Switch */}
            <div
              className="ap-mode-switch"
              style={{ '--seg-idx': isSimpleMode ? 0 : 1 } as React.CSSProperties}
              role="group"
              aria-label={tr('工作模式切换', 'Mode Switch')}
              title={tr('一键切换简洁模式（纯净群聊+步骤）与专业模式（自由流程图+完整工作台）', 'Switch between Simple Mode and Pro Studio')}
            >
              <span className="ap-seg-slider" aria-hidden="true" />
              <button
                type="button"
                className={isSimpleMode ? 'active' : ''}
                aria-pressed={isSimpleMode}
                onClick={() => handleSwitchAppMode('simple')}
              >
                {tr('简洁', 'Simple')}
              </button>
              <button
                type="button"
                className={!isSimpleMode ? 'active' : ''}
                aria-pressed={!isSimpleMode}
                onClick={() => handleSwitchAppMode('pro')}
              >
                {tr('专业', 'Pro')}
              </button>
            </div>

            <span className="ap-tb-sep" aria-hidden="true" />

            {/* Group 1: Split Views (mutually exclusive) */}
            {!isSimpleMode && (
              <button
                type="button"
                className={`studio-canvas-toggle ${showProjectWorkspace ? 'active' : ''}`}
                aria-label={tr('工作区', 'Workspace')}
                title={`${tr('打开 / 收起本地项目工作区', 'Toggle Local Workspace')}: ${repoPath}`}
                onClick={() => {
                  if (showProjectWorkspace) {
                    closeRightSplitPane();
                  } else {
                    openProjectWorkspace();
                  }
                }}
              >
                <FolderOpen size={13} />
                <span>{tr('工作区', 'Workspace')}</span>
              </button>
            )}

            <button
              type="button"
              className={`studio-canvas-toggle ${showCanvas ? 'active' : ''}`}
              aria-label={isSimpleMode ? tr('步骤流', 'Steps') : tr('画布', 'Canvas')}
              title={
                isSimpleMode
                  ? tr('打开 / 收起步骤式工作流面板', 'Toggle Step Workflow Pane')
                  : tr('打开 / 收起可视化工作流画布（支持分屏拖拽与全屏）', 'Toggle Visual Workflow Canvas')
              }
              onClick={() => {
                if (showCanvas) {
                  closeRightSplitPane();
                } else {
                  openWorkflowCanvas();
                }
              }}
            >
              <Layers size={13} />
              <span>{isSimpleMode ? tr('步骤流', 'Steps') : tr('画布', 'Canvas')}</span>
            </button>

            {!isSimpleMode && window.desktopApi?.browser && (
              <button
                type="button"
                className={`studio-canvas-toggle ${showSharedBrowser ? 'active' : ''}`}
                title={tr('共用浏览器：你和成员看同一个网页，成员操作时你能看到、随时接手', 'Shared browser: you and the members see the same page')}
                onClick={toggleSharedBrowser}
              >
                <Globe size={13} />
                <span>{tr('浏览器', 'Browser')}</span>
              </button>
            )}

            {!isSimpleMode && (
              <button
                type="button"
                className={`studio-icon-btn ${showWorkspace ? 'active' : ''}`}
                title={tr('任务进度、资料库与列表编排', 'Task Progress, Materials & List View')}
                onClick={() => {
                  setProgressTarget(null);
                  setShowWorkspace((v) => {
                    const next = !v;
                    if (next) {
                      setShowCanvas(false);
                      setShowProjectWorkspace(false);
                      setShowSharedBrowser(false);
                      setCanvasFullscreen(false);
                    }
                    return next;
                  });
                }}
              >
                <PanelRight size={15} />
              </button>
            )}

            <span className="ap-tb-sep" aria-hidden="true" />

            {/* Group 2: Skydive Desktop Pilot & Discreet Rinne Assistant */}
            <button
              type="button"
              className={`studio-icon-btn ${showDesktopPilot ? 'active' : ''}`}
              style={{ position: 'relative' }}
              title={tr('桌面领航 (Skydive)：看屏高亮指引、安全确认操控与一键急停', 'Desktop Pilot (Skydive): screen vision, visual guides & guarded control')}
              aria-pressed={showDesktopPilot}
              onClick={toggleDesktopPilot}
            >
              <Monitor size={14} />
              {desktopPilotBadge.pendingCount > 0 ? (
                <span className="ap-dp-dot is-pending" />
              ) : desktopPilotBadge.paused ? (
                <span className="ap-dp-dot is-paused" />
              ) : desktopPilotBadge.mode !== 'off' ? (
                <span className="ap-dp-dot is-active" />
              ) : null}
            </button>

            <button
              type="button"
              className={`studio-icon-btn ${rinneOpen ? 'active' : ''}`}
              style={{ position: 'relative' }}
              title={tr('打开 / 收起 Rinne 常驻助手', 'Toggle Rinne Assistant')}
              aria-pressed={rinneOpen}
              onClick={() => setRinneOpen((v) => !v)}
            >
              <Sparkles size={15} />
              {rinneMissed > 0 && !rinneOpen && <span className="ap-rinne-dot" />}
            </button>

            <span className="ap-tb-sep" aria-hidden="true" />

            {/* Group 3: Sliding Language Segmented Control, Theme Morph & Appearance Control Center */}
            {languageSwitch}

            <button
              type="button"
              className="studio-icon-btn theme-quick"
              title={
                theme === 'dark'
                  ? tr('切换为浅色模式', 'Switch to Light Mode')
                  : tr('切换为深色模式', 'Switch to Dark Mode')
              }
              onClick={e => changeAppearance(e, 'theme', () => setTheme(t => t === 'dark' ? 'light' : 'dark'))}
            >
              <span key={theme} className="ap-icon-morph">
                {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              </span>
            </button>

            <button
              ref={appearanceTriggerRef}
              type="button"
              className={`studio-icon-btn ${showAppearanceMenu ? 'active' : ''}`}
              title={tr('外观与显示设置', 'Appearance & Display')}
              aria-expanded={showAppearanceMenu}
              onClick={() => {
                closeAllComposerPopovers();
                setShowAppearanceMenu((v) => !v);
              }}
            >
              <Palette size={15} />
            </button>
          </div>

          {showAppearanceMenu && (
            <div
              ref={appearanceMenuRef}
              className="ap-ctrl-popover"
              role="dialog"
              aria-label={tr('外观设置', 'Appearance Settings')}
            >
              <div className="ap-ctrl-title">{tr('外观与显示', 'Appearance')}</div>
              <div className="ap-ctrl-row compact-language">
                <span className="ap-ctrl-label">{tr('界面语言', 'Language')}</span>
                {languageSwitch}
              </div>

              <div className="ap-ctrl-row">
                <span className="ap-ctrl-label">{tr('工作模式', 'Mode')}</span>
                <div
                  className="ap-ctrl-seg"
                  style={{ '--seg-idx': isSimpleMode ? 0 : 1 } as React.CSSProperties}
                >
                  <span className="ap-seg-slider" aria-hidden="true" />
                  <button
                    type="button"
                    className={isSimpleMode ? 'active' : ''}
                    onClick={() => handleSwitchAppMode('simple')}
                  >
                    {tr('简洁', 'Simple')}
                  </button>
                  <button
                    type="button"
                    className={!isSimpleMode ? 'active' : ''}
                    onClick={() => handleSwitchAppMode('pro')}
                  >
                    {tr('专业', 'Pro')}
                  </button>
                </div>
              </div>

              <div className="ap-ctrl-row">
                <span className="ap-ctrl-label">{tr('明暗模式', 'Theme')}</span>
                <div
                  className="ap-ctrl-seg"
                  style={{ '--seg-idx': theme === 'dark' ? 1 : 0 } as React.CSSProperties}
                >
                  <span className="ap-seg-slider" aria-hidden="true" />
                  <button
                    type="button"
                    className={theme === 'light' ? 'active' : ''}
                    onClick={e => theme !== 'light' && changeAppearance(e, 'theme', () => setTheme('light'))}
                  >
                    {tr('浅色', 'Light')}
                  </button>
                  <button
                    type="button"
                    className={theme === 'dark' ? 'active' : ''}
                    onClick={e => theme !== 'dark' && changeAppearance(e, 'theme', () => setTheme('dark'))}
                  >
                    {tr('深色', 'Dark')}
                  </button>
                </div>
              </div>

              <div className="ap-ctrl-row">
                <span className="ap-ctrl-label">{tr('界面风格', 'Style')}</span>
                <div
                  className="ap-ctrl-seg is-3way"
                  style={{ '--seg-idx': SKINS.findIndex(s => s.id === skin) } as React.CSSProperties}
                >
                  <span className="ap-seg-slider" aria-hidden="true" />
                  {SKINS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={skin === s.id}
                      className={skin === s.id ? 'active' : ''}
                      onClick={e => skin !== s.id && changeAppearance(e, 'skin', () => setSkin(s.id))}
                    >
                      {s.id === 'graphite' ? tr('石墨', 'Slate') : s.id === 'apple' ? 'Apple' : tr('终端', 'CRT')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ap-ctrl-row">
                <span className="ap-ctrl-label">{tr('字体风格', 'Font')}</span>
                <div
                  className="ap-ctrl-seg is-3way"
                  style={
                    {
                      '--seg-idx': fontStyle === 'sans' ? 0 : fontStyle === 'serif' ? 1 : 2,
                    } as React.CSSProperties
                  }
                >
                  <span className="ap-seg-slider" aria-hidden="true" />
                  <button
                    type="button"
                    className={fontStyle === 'sans' ? 'active' : ''}
                    onClick={() => setFontStyle('sans')}
                  >
                    {tr('黑体', 'Sans')}
                  </button>
                  <button
                    type="button"
                    className={fontStyle === 'serif' ? 'active' : ''}
                    onClick={() => setFontStyle('serif')}
                  >
                    {tr('衬线', 'Serif')}
                  </button>
                  <button
                    type="button"
                    className={fontStyle === 'mono' ? 'active' : ''}
                    onClick={() => setFontStyle('mono')}
                  >
                    {tr('等宽', 'Mono')}
                  </button>
                </div>
              </div>

              <div className="ap-ctrl-row">
                <span className="ap-ctrl-label">{tr('字号显示', 'Text Size')}</span>
                <GlassRange
                  label={tr('字号显示', 'Text Size')}
                  options={[tr('紧凑', 'Small'), tr('标准', 'Default'), tr('舒展', 'Large')]}
                  value={CHAT_TEXT_SIZES.indexOf(textSize)}
                  onChange={(index) => setTextSize(CHAT_TEXT_SIZES[index] ?? 'standard')}
                />
              </div>

              <div className="ap-ctrl-row">
                <span className="ap-ctrl-label">{tr('回复展示', 'Replies')}</span>
                <div
                  className="ap-ctrl-seg"
                  style={{ '--seg-idx': chatReplyCompact ? 0 : 1 } as React.CSSProperties}
                >
                  <span className="ap-seg-slider" aria-hidden="true" />
                  <button
                    type="button"
                    className={chatReplyCompact ? 'active' : ''}
                    onClick={() => {
                      setChatReplyCompact(true);
                      flash(tr('长回复将先展示简洁摘要，点击可展开详情', 'Long replies now show a concise brief first'));
                    }}
                  >
                    {tr('简洁摘要', 'Brief')}
                  </button>
                  <button
                    type="button"
                    className={!chatReplyCompact ? 'active' : ''}
                    onClick={() => {
                      setChatReplyCompact(false);
                      flash(tr('回复将默认展开完整全文', 'Replies now expand in full by default'));
                    }}
                  >
                    {tr('完整全文', 'Full')}
                  </button>
                </div>
              </div>

              <div className="ap-ctrl-row">
                <span className="ap-ctrl-label">{tr('看板娘立绘', 'Mascot Portrait')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showRinne}
                  className={`pill-switch ${showRinne ? 'on' : ''}`}
                  onClick={() => {
                    setShowRinne((v) => !v);
                    flash(showRinne ? tr('立绘已收起', 'Portrait hidden') : tr('立绘已显示', 'Portrait shown'));
                  }}
                >
                  <span className="pill-switch-thumb" />
                </button>
              </div>
            </div>
          )}
        </header>

        {hasWorkflowActivity && workflow && activeRun && (
          <RunProgress key={"progress:" + activeRun.id} run={activeRun} workflow={workflow} onInspect={nodeId => {
            setProgressTarget({ runId: activeRun.id, nodeId });
            setShowCanvas(false);
            setShowProjectWorkspace(false);
            setShowSharedBrowser(false);
            setCanvasFullscreen(false);
            setWorkspaceTab('progress');
            setShowWorkspace(true);
          }} />
        )}

        <VersionNotice hasDraft={!!input || !!pendingAttachments.length || !!roomDrafts.current.size || uploadingFiles || sendLaunching || isRunning}/>
        {/* Editorial Centered Conversation Feed */}
        <MessageSearch roomId={activeRun?.id || "fresh"} key={activeRun?.id || "fresh"} api={searchRef} feed={feedRef} messages={messages} enabled={!isFreshRoom && !canvasFullscreen}>
        <div id="conversation-feed" ref={feedRef} className="studio-feed">
          <div key={activeRun?.id || 'fresh'} className="studio-feed-inner ap-room-enter">
            {!isFreshRoom && (
              <header className="jr-running-head" aria-label={tr('当前会话', 'Current Session')}>
                <span className="jr-rh-brand">{BRAND.title}</span>
                <span>{issueLabel(activeRun?.id)}</span>
                <span className="jr-rh-title">{tl(activeRun?.title)}</span>
                <span className="jr-rh-count">
                  {isEn ? `${realMessages.length} messages` : `${realMessages.length} 条消息`}
                </span>
                <button
                  type="button"
                  className={`jr-rh-brief-toggle ${chatReplyCompact ? 'is-active' : ''}`}
                  title={
                    chatReplyCompact
                      ? tr('当前：真实聊天室风格（长回复先显示简洁版，点击展开详情）。点击切换为默认全文展开', 'Brief mode: long replies show a concise summary first. Click for full text')
                      : tr('当前：默认完整展开。点击切换为聊天室简洁版（长回复折叠，点开看详情）', 'Full mode: replies show in full. Click for concise chatroom briefs')
                  }
                  onClick={() => {
                    const next = !chatReplyCompact;
                    setChatReplyCompact(next);
                    flash(
                      next
                        ? tr('已切换为聊天室简洁版：长回复先看摘要，点「展开详情」看全文', 'Switched to concise chatroom briefs')
                        : tr('已切换为完整全文模式', 'Switched to full reply display'),
                    );
                  }}
                >
                  {chatReplyCompact ? tr('简洁气泡', 'Brief') : tr('全文模式', 'Full')}
                </button>
              </header>
            )}
            {isFreshRoom ? (
              <JournalCover
                appMode={appMode}
                showRinne={showRinne}
                onTalkToRinne={() => setRinneOpen((v) => !v)}
                rinneBadge={rinneMissed > 0 && !rinneOpen}
                runs={runs}
                issue={coverIssue}
                memberCount={activeMembers.length}
                workflowName={workflow?.name || tr('多模型协作工作流', 'Multi-Agent Workflow')}
                steps={coverSteps}
                onOpenSteps={openWorkflowCanvas}
                quickActions={[
                  { label: tr('邀请 Agent 接入', 'Invite Agent'), onPick: () => setShowInvite(true) },
                  ...QUICK_PROMPTS.map(q => ({
                    label: tr(q.title, q.en),
                    hint: input.trim() ? tr('追加到草稿', 'Append to draft') : tr('填入示例，发送前可修改', 'Insert an editable example'),
                    onPick: () => insertExample(tr(q.text, q.promptEn)),
                  })),
                ]}
              />
            ) : (
              <>
                {(() => {
                  const renderMsg = (msg: ChatMessage) => {
                  if (msg.role === 'system') {
                    return (
                      <div key={msg.id} data-chat-id={msg.id} className="studio-sys-event">
                        <MarkdownView content={msg.content} />
                      </div>
                    );
                  }

                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} data-chat-id={msg.id} className={`studio-user-turn ${msg.retracted ? 'is-retracted' : ''}`}>
                        {!msg.retracted && activeRun && (
                          <div className="user-msg-actions">
                            {quoteAction(msg, tr('我', 'Me'))}
                            <BookmarkButton id={msg.id} />
                            <button
                              type="button"
                              title={tr('撤回：停掉这条消息引出的回复，后面的成员不会再看到它；它们改过的文件也从协作分支撤回', 'Retract: stop the replies it started and hide it from later prompts; their file changes leave the collaboration branch')}
                              onClick={() => void handleRetract(msg, false)}
                            >
                              <Undo2 size={12} />
                              {tr('撤回', 'Retract')}
                            </button>
                            <button
                              type="button"
                              title={tr('撤回后把这条消息放回输入框，改好再发', 'Retract and put it back in the input box to fix and resend')}
                              onClick={() => void handleRetract(msg, true)}
                            >
                              <Pencil size={12} />
                              {tr('编辑重发', 'Edit & resend')}
                            </button>
                          </div>
                        )}
                        <div className="studio-user-bubble">
                          {msg.retracted && <div className="studio-user-tag">{tr('已撤回', 'Retracted')}</div>}
                          {msg.stageTitle && !(msg.stageTitle.startsWith("@") && msg.stageTitle.split(/\s+(?=@)/).every(tag => hasMentionTag(msg.content, tag.slice(1)))) && (
                            <div className="studio-user-tag">{msg.stageTitle}</div>
                          )}
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="msg-attachments">
                              {msg.attachments.map((att) =>
                                isQuote(att) ? (() => {
                                  const source = quoteSource(att, messages);
                                  const preview = source && (att.id.startsWith('excerpt:')
                                    ? (att.textContent ? att : undefined) : makeQuote(source, att.name));
                                  return <button type="button" className="chat-quote-source" key={att.id}
                                    disabled={!preview} onClick={() => preview && setPreviewAttachment(preview)}>
                                    <ReplyIcon size={14}/><strong>{att.name}</strong>
                                    <span>{preview ? preview.textContent?.slice(0, 160) : tr('原消息已不可用', 'Original unavailable')}</span>
                                  </button>;
                                })() :
                                att.mimeType?.startsWith('image/') && att.url ? (
                                  <button
                                    key={att.id}
                                    type="button"
                                    className="msg-att-img-wrap"
                                    title={`点击查看大图：${att.name}`}
                                    onClick={() => setPreviewAttachment(att)}
                                  >
                                    <img src={att.url} alt={att.name} className="msg-att-img" />
                                  </button>
                                ) : (
                                  <span key={att.id} className="msg-att-file" title={att.savedPath || att.name}>
                                    <span className="att-ext-pill">{getFileExtBadge(att.name)}</span>
                                    <span className="msg-att-file-name">{att.name}</span>
                                    <span className="att-size">{formatFileSize(att.size)}</span>
                                  </span>
                                ),
                              )}
                            </div>
                          )}
                          <div className="studio-user-text">{msg.content}</div>
                        </div>
                      </div>
                    );
                  }

                  // Editorial borderless AI turn (Claude / Codex / Antigravity style!)
                  const liveProfile = memberProfileMap[msg.senderId];
                  const displaySenderName = authorLabel(msg,liveProfile?.name || msg.senderName);
                  const issue=<RecordIssue msg={msg} room={activeRun?.id} member={displaySenderName}
                    details={activeRun?.messages.find(m=>m.id===msg.replyTo)?.attachments?.map(a=>a.mimeType).join(', ')}
                    onToast={flash} onView={()=>setShowTroubleshoot(true)}/>;
                  const displayAvatar = liveProfile?.avatar ?? msg.avatar;
                  const displayColor = liveProfile?.color || msg.accentColor || '#18181b';

                  return (
                    <article
                      key={msg.id}
                      data-chat-id={msg.id}
                      className={`studio-ai-turn ${msg.retracted ? 'is-retracted' : ''}`}
                      title={msg.retracted ? tr('这条回复已随你的消息一起撤回，后面的成员看不到它', 'Retracted with your message; later members do not see it') : undefined}
                    >
                      <ReplyHeader msg={msg} issue={issue} quote={quoteAction(msg, displaySenderName)}
                        copied={copiedId === msg.id} onCopy={() => void handleCopyMsg(msg)}
                        onArchive={() => void handleArchiveMessageToKnowledge(msg)}
                        onRerun={msg.stageId && msg.stageId !== 'user_requirement' && runWorkflow?.nodes.some(node => node.id === msg.stageId)
                          ? () => void handleRerunFromNode(msg.stageId!) : undefined}>
                        <MemberAvatar
                          name={displaySenderName}
                          avatar={displayAvatar}
                          color={displayColor}
                          size={22}
                          radius={6}
                        />
                        <span className="studio-ai-name">{displaySenderName}</span>
                        {msg.stageTitle && msg.stageTitle !== '自由聊天' && (
                          <span className="studio-ai-role">{tl(msg.stageTitle)}</span>
                        )}
                      </ReplyHeader>

                      <div
                        className={`studio-ai-content ${msg.status === 'error' && !msg.content.startsWith('已取消等待') ? 'is-error' : ''}`}
                      >
                        {msg.steps && msg.steps.length > 0 && <StepsReview steps={msg.steps} />}
                        {msg.status==='error' && !msg.content.startsWith('已取消等待') &&
                          (msg.content.length>180 || isNetworkBlock(msg.content) || /"api_error_status"/.test(msg.content)) ? (
                          <div className="reply-failure">
                            <div>{failureBrief(msg.content,isEn).summary}</div>
                            {isNetworkBlock(msg.content) && <div>{tr('请检查当前网络是否受支持，或更换可用模型。','Check network availability or choose another model.')}</div>}
                            <details>
                              <summary>{tr('错误详情','Error details')}</summary>
                              <pre>{msg.content}</pre>
                            </details>
                          </div>
                        ) : <FoldableContent
                          messageId={msg.id}
                          content={msg.content}
                          compact={chatReplyCompact}
                          streaming={msg.status === 'streaming'}
                          disabled={msg.status === 'error'}
                        >
                          <MarkdownView content={msg.content} />
                        </FoldableContent>}
                        {msg.content.includes('workspace-edit') && activeRun && <SuggestedEdits room={activeRun.id} msg={msg}
                          parent={activeRun.messages.find(parent=>parent.id===msg.replyTo)}/>}
                        {msg.relayEnd && (
                          <div style={{fontSize:12,opacity:0.72,marginTop:10}}>
                            {msg.relayEnd === 'limit' ? tr('已达到本轮接力上限','Relay limit reached')
                              : msg.relayEnd === 'off' ? tr('单轮回复已结束，自动接力已关闭','Automatic relay is off')
                              : msg.relayEnd === 'failed' ? tr('有成员未完成回复，接力已结束','A reply did not finish')
                              : tr('未检测到新的接话邀请，可 @ 成员继续','No new invitation. Mention someone to continue.')}
                          </div>
                        )}

                        {activeRun && msg.worktree && msg.worktree.status !== 'empty' && msg.status !== 'streaming' && (
                          <div className="chat-wt-wrap">
                            <WorktreePanel
                              wt={msg.worktree}
                              title={tr('这条回复的改动', 'Changes in this reply')}
                              emptyText={tr('这条回复没有改文件。', 'This reply changed no files.')}
                              loadDiff={() => api.getMessageWorktreeDiff(activeRun.id, msg.id)}
                              resolveAction={async (action) => {
                                const { run } = await api.resolveMessageWorktree(activeRun.id, msg.id, action);
                                setActiveRun(run);
                              }}
                            />
                          </div>
                        )}

                        {msg.workspaceChanges && msg.workspaceChanges.length > 0 && (
                          <div className="chat-direct-writes">
                            <div className="chat-direct-writes-head">
                              <FilePen size={12} />
                              <strong>
                                {tr(
                                  `直接改了工作区 ${msg.workspaceChanges.length} 个文件`,
                                  `Wrote ${msg.workspaceChanges.length} files in the workspace directly`,
                                )}
                              </strong>
                            </div>
                            <ul>
                              {msg.workspaceChanges.slice(0, 12).map((f) => (
                                <li key={f}>{f}</li>
                              ))}
                              {msg.workspaceChanges.length > 12 && (
                                <li>… {tr(`还有 ${msg.workspaceChanges.length - 12} 个`, `${msg.workspaceChanges.length - 12} more`)}</li>
                              )}
                            </ul>
                            <div className="chat-direct-writes-note">
                              {msg.workspaceChangesShared
                                ? tr(
                                    '同一时间还有其他成员在改，这里可能包含他们的改动。没有独立分支，要撤销请用 git。',
                                    'Another member was writing at the same time, so this may include their changes. No separate branch: undo with git.',
                                  )
                                : tr('没有独立分支，要撤销请用 git。', 'No separate branch: undo with git.')}
                            </div>
                          </div>
                        )}

                        {msg.status==='error' && !msg.content.startsWith('已取消等待') && !msg.retracted && <div className="issue-actions">{issue}</div>}
                        {msg.status === 'error' && (() => {
                          if (msg.content.startsWith('已取消等待')) return null;
                          if (/^(doubao|deepseek)-web-/.test(msg.senderId)) return (
                            <div className="error-diag-ops">
                              <button type="button" className="btn btn-ink btn-sm" onClick={()=>void webFeedback.openMember(msg.senderId)}>
                                <Globe size={13} /> {tr('打开网页检查','Check web chat')}
                              </button>
                            </div>
                          );
                          if(directDesktopOnly(msg.senderId) || isNetworkBlock(msg.content)) return null;
                          const diag = diagnoseMessageError(msg.content);
                          const isExternalAgent = connectedAgents.some((a) => a.id === msg.senderId);
                          return (
                            <div className="error-diag-card">
                              <div className="error-diag-head">
                                <Wrench size={12} />
                                <strong>{tr('解决方法', 'Troubleshooting')} · {diag.title}</strong>
                              </div>
                              <div className="error-diag-reason">{diag.reason}</div>
                              <ul className="error-diag-steps">
                                {diag.steps.map((st, idx) => (
                                  <li key={idx}>{st}</li>
                                ))}
                              </ul>
                              <div className="error-diag-ops">
                                {diag.suggestStandby && isExternalAgent && (
                                  <button
                                    type="button"
                                    className="btn btn-ink btn-sm"
                                    style={{ height: 25, fontSize: 11 }}
                                    onClick={async () => {
                                      await navigator.clipboard.writeText(buildStandbyPrompt(msg.senderId));
                                      setCopiedId(`err_standby_${msg.id}`);
                                      flash(
                                        tr(
                                          `已复制「${displaySenderName}」保活待命指令`,
                                          `Copied standby prompt for "${displaySenderName}"`,
                                        ),
                                      );
                                      setTimeout(() => setCopiedId(''), 1800);
                                    }}
                                  >
                                    <Copy size={11} />
                                    {copiedId === `err_standby_${msg.id}`
                                      ? tr('已复制保活指令', 'Copied Standby')
                                      : tr('复制保活待命指令', 'Copy Standby Prompt')}
                                  </button>
                                )}
                                {diag.suggestProviders && (
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    style={{ height: 25, fontSize: 11 }}
                                    onClick={() => setShowProviders(true)}
                                  >
                                    <Settings2 size={11} />
                                    {tr('检查模型池', 'Model Pool')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  style={{ height: 25, fontSize: 11 }}
                                  onClick={() => setShowTroubleshoot(true)}
                                >
                                  <Wrench size={11} />
                                  {tr('排障中心', 'Diagnostics')}
                                </button>
                              </div>
                            </div>
                          );
                        })()}

                      </div>
                    </article>
                  );
                  };
                  const visible = messages.filter(
                    (m) =>
                      !(m.role === 'system' && m.content.startsWith('欢迎来到')) &&
                      m.status !== 'streaming',
                  );
                  // several members answering the same message: one card, read one reply at a time
                  return groupReplies(visible).map((item) =>
                    item.kind === 'msg' ? (
                      renderMsg(item.msg)
                    ) : (
                      <ReplyGroup
                        key={`group-${item.replyTo}`}
                        msgs={item.msgs}
                        render={renderMsg}
                        memberOf={(m) => {
                          const live = memberProfileMap[m.senderId];
                          return {
                            name: authorLabel(m,live?.name || m.senderName),
                            avatar: live?.avatar ?? m.avatar,
                            color: live?.color || m.accentColor || '#18181b',
                          };
                        }}
                      />
                    ),
                  );
                })()}

                {/* Dedicated Live Waiting / Processing Tray (strictly separate from formal reply cards!) */}
                {(() => {
                  const pendingList = messages.filter(
                    (m) => m.role === 'assistant' && !m.retracted && m.status === 'streaming',
                  );
                  if (pendingList.length === 0) return null;
                  return (
                    <section className="live-pending-tray" role="status" aria-live="polite">
                      <div className="lpt-head">
                        <span className="lpt-head-left">
                          <span className="lpt-pulse" />
                          <span>
                            {isEn
                              ? `In Progress · ${pendingList.length} ${pendingList.length === 1 ? 'member' : 'members'}`
                              : `接单与处理中 · ${pendingList.length} 位成员`}
                          </span>
                        </span>
                        <span className="lpt-head-hint">
                          {tr(
                            '完成后将按实际到达顺序进入上方正式对话',
                            'Replies move above in actual arrival order once finished',
                          )}
                        </span>
                      </div>

                      <div className="lpt-list">
                        {pendingList.map((msg) => {
                          const liveProfile = memberProfileMap[msg.senderId];
                          const displaySenderName = authorLabel(msg,liveProfile?.name || msg.senderName);
                          const issue=<RecordIssue msg={msg} room={activeRun?.id} member={displaySenderName}
                    details={activeRun?.messages.find(m=>m.id===msg.replyTo)?.attachments?.map(a=>a.mimeType).join(', ')}
                    onToast={flash} onView={()=>setShowTroubleshoot(true)}/>;
                  const displayAvatar = liveProfile?.avatar ?? msg.avatar;
                          const displayColor = liveProfile?.color || msg.accentColor || '#18181b';
                          const liveAgent = connectedAgents.find((a) => a.id === msg.senderId);
                          const manualClient = /^(deskcopy|botcopy)-/.test(msg.senderId);
                          const webTask = /^(doubao|deepseek)-web-/.test(msg.senderId);
                          const isNowListening = Boolean(liveAgent?.listening);
                          const isBridgeAgent = manualClient ||
                            Boolean(liveAgent?.lastBridgeAt) ||
                            Boolean(msg.stageTitle?.includes('文件桥接'));
                          const createdMs = new Date(msg.createdAt).getTime();
                          const liveNowMs = Math.max(wakeNowTick, createdMs);
                          const elapsedSec = Number.isFinite(createdMs)
                            ? Math.max(0, (liveNowMs - createdMs) / 1000)
                            : 0;
                          const elapsedWhole = Math.floor(elapsedSec);
                          const elapsedLabel =
                            elapsedWhole >= 60
                              ? `${Math.floor(elapsedWhole / 60)}m ${elapsedWhole % 60}s`
                              : `${elapsedWhole}s`;
                          const lastListenAgeSec = liveAgent?.lastListenAt
                            ? Math.max(
                                0,
                                (liveNowMs - new Date(liveAgent.lastListenAt).getTime()) / 1000,
                              )
                            : Infinity;
                          const isClaimed =
                            !msg.wakePrompt &&
                            Boolean(
                              msg.stageTitle?.includes('已接单') ||
                                msg.logs.some((l) => l.includes('已接单') || l.includes('实时监听直达')),
                            );
                          const latestProgressLog = [...msg.logs]
                            .reverse()
                            .find(
                              (l) =>
                                l.trim() &&
                                !l.startsWith('[上下文]') &&
                                !l.startsWith('[按需待唤醒]') &&
                                !l.startsWith('[实时监听直达]'),
                            );
                          const verifying = webTask && (latestProgressLog?.includes('人机验证') ||
                            (webFeedback.states[msg.senderId]?.verify && liveAgent?.activeTaskId===msg.bridgeTaskId));
                          const inReconnectGrace =
                            !isBridgeAgent && !isClaimed && lastListenAgeSec < 30 && elapsedSec < 8;
                          const showWakeHelper = manualClient ? !!msg.bridgeTaskId :
                            !webTask && Boolean(msg.wakePrompt) && !isNowListening && !inReconnectGrace;
                          const isStalledClaimed =
                            isClaimed && elapsedSec >= 45 && (!isBridgeAgent && !latestProgressLog || /^(doubao|deepseek)-web-/.test(msg.senderId));
                          const isStalledWaiting = !webTask && (
                            (Boolean(msg.wakePrompt) && !isClaimed && !isBridgeAgent && elapsedSec >= 25) || isStalledClaimed);
                          const generating = !webTask && !isStalledWaiting && !msg.wakePrompt && (!isBridgeAgent || isClaimed);
                          const canManualPaste = Boolean(liveAgent);
                          const wakeExpanded = Boolean(expandedWakeIds[msg.id]);

                          const phase = generating ? replyPhase(msg) : null;
                          const statusText = manualClient?tr('等待粘贴回复','Waiting for manual reply'):webTask
                            ? verifying ? tr('等待真人验证','Verification required') : latestProgressLog || tr('等待网页扩展接单','Waiting for browser extension')
                            : latestProgressLog
                            ? latestProgressLog
                            : isStalledClaimed
                              ? tr(
                                  '已接单但超过 45s 无回复：对方可能卡在确认框，或后台 wait 脱离对话，可点右侧跳过 / 手动粘贴',
                                  'Claimed with no reply for >45s: member may be stuck or detached — skip or paste manually',
                                )
                              : isClaimed
                                ? tr('已接单，等待模型生成并回传…', 'Claimed — awaiting model reply…')
                                : isBridgeAgent
                                  ? tr(
                                      '已写入本地桥接目录，等待回执…',
                                      'Written to local bridge folder — awaiting reply…',
                                    )
                                  : isStalledWaiting
                                    ? tr(
                                        '尚未接单：对方当前未在监听，请切去成员端唤醒或点右侧跳过 / 手动粘贴',
                                        'Not claimed yet: member is not listening — wake it, skip, or paste manually',
                                      )
                                    : msg.wakePrompt
                                      ? isNowListening
                                        ? tr('已推送给待命成员，等待接单…', 'Pushed to listening member…')
                                        : inReconnectGrace
                                          ? tr('任务已入队，等待成员拉取…', 'Queued — waiting for member to pull…')
                                          : tr(
                                              '任务已入队，对方当前未监听（可点右侧复制指令）',
                                              'Queued — member not listening (copy prompt on right)',
                                            )
                                      : tr('等待回复', 'Waiting for reply');

                          return (
                            <div
                              key={msg.id}
                              className={`lpt-card ${isStalledWaiting ? 'is-wake' : showWakeHelper ? (isBridgeAgent ? 'is-bridge' : 'is-wake') : 'is-active'}`}
                            >
                              {verifying && <div role="alert" style={{display:'flex',alignItems:'center',gap:10,marginBottom:8,color:'#d99a31'}}>
                                <strong>{displaySenderName} · {tr('请在网页完成人机验证，无需重发','Verify in the browser. No need to resend.')}</strong>
                                <button type="button" className="btn btn-ink btn-sm" onClick={()=>void webFeedback.openMember(msg.senderId)}>
                                  <Globe size={13}/>{tr('去验证','Verify')}
                                </button>
                              </div>}
                              {msg.waitingMember && <div style={{ fontSize: 12, marginBottom: 6 }}>{tr("下一位", "Next")} · {msg.waitingMember} {tr("等待本条回复回传后接话", "will respond after this reply arrives")}</div>}
                              <div className="lpt-row">
                                <div className="lpt-who">
                                  <MemberAvatar
                                    name={displaySenderName}
                                    avatar={displayAvatar}
                                    color={displayColor}
                                    size={20}
                                    radius={5}
                                    status="busy"
                                  />
                                  <span className="lpt-name">{displaySenderName}</span>
                                  {msg.stageTitle && !verifying && (
                                    <span className="lpt-stage">{msg.stageTitle}</span>
                                  )}
                                </div>

                                <div className="lpt-status">
                                  {generating ? <span key={phase} className={'lpt-phase is-' + phase} aria-hidden="true">
                                    {phase === 'writing' ? <Pencil size={15} /> : phase === 'working' ? <AppleSpinner size={14} /> : <ThinkingOrb size={24} />}
                                  </span> : !isStalledWaiting && !verifying && <AppleSpinner size={13} />}
                                  <span className="lpt-status-text" role="status" title={statusText}>
                                    {phase === 'writing' ? tr('正在撰写回复', 'Writing reply')
                                      : phase === 'working' ? tr('正在执行步骤', 'Running tools') : statusText}
                                  </span>
                                  <span className="lpt-elapsed">{elapsedLabel}</span>
                                </div>

                                <div className="lpt-actions">
                                  {webTask && !verifying && <button type="button" className="btn btn-ink btn-sm" onClick={()=>void webFeedback.openMember(msg.senderId)}>{tr('查看网页','Open page')}</button>}
                                  {showWakeHelper && isBridgeAgent && (!manualClient || msg.bridgeDirectPrompt) && (
                                    <>
                                      <button
                                        type="button"
                                        className="btn btn-ink btn-sm wake-mini-btn"
                                        title={tr(
                                          manualClient?'只复制本轮问题':'复制单轮直答指令（直接包含本轮问题与回执文件路径，不含轮询/待命字眼）',
                                          'Copy one-shot reply prompt (includes this question and reply file path)',
                                        )}
                                        onClick={async () => {
                                          await navigator.clipboard.writeText(
                                            msg.bridgeDirectPrompt ||
                                              buildFileBridgePrompt(msg.senderId, displaySenderName),
                                          );
                                          setCopiedId(`bridge_${msg.id}`);
                                          flash(
                                            tr(
                                              `已复制本轮直答指令，直接粘贴发给「${displaySenderName}」即可`,
                                              `Copied prompt — paste it to "${displaySenderName}"`,
                                            ),
                                          );
                                          setTimeout(() => setCopiedId(''), 2000);
                                        }}
                                      >
                                        <Copy size={11} />
                                        {copiedId === `bridge_${msg.id}`
                                          ? tr('已复制', 'Copied')
                                          : tr('复制本轮问题', 'Copy Prompt')}
                                      </button>
                                      <button
                                        type="button"
                                        className="btn btn-sm wake-mini-btn"
                                        onClick={() => {
                                          if (manualReplyMsgId === msg.id) {
                                            setManualReplyMsgId(null);
                                          } else {
                                            setManualReplyMsgId(msg.id);
                                            setManualReplyText('');
                                          }
                                        }}
                                      >
                                        {manualReplyMsgId === msg.id
                                          ? tr('收起', 'Hide')
                                          : tr('粘贴回复', 'Paste Reply')}
                                      </button>
                                    </>
                                  )}

                                  {showWakeHelper && !isBridgeAgent && (
                                    <>
                                      <button
                                        type="button"
                                        className="btn btn-ink btn-sm wake-mini-btn"
                                        title={tr(
                                          '复制零耗保活长连接待命指令发给该模型',
                                          'Copy zero-token keepalive standby prompt for this agent',
                                        )}
                                        onClick={async () => {
                                          await navigator.clipboard.writeText(
                                            buildStandbyPrompt(msg.senderId),
                                          );
                                          setCopiedId(`standby_${msg.id}`);
                                          flash(
                                            tr(
                                              '已复制保活待命指令，发给对方即可恢复自动秒回',
                                              'Copied standby prompt — send to restore auto-reply',
                                            ),
                                          );
                                          setTimeout(() => setCopiedId(''), 1800);
                                        }}
                                      >
                                        <Terminal size={11} />
                                        {copiedId === `standby_${msg.id}`
                                          ? tr('已复制', 'Copied')
                                          : tr('保活指令', 'Standby')}
                                      </button>
                                      <button
                                        type="button"
                                        className="btn btn-sm wake-mini-btn"
                                        onClick={async () => {
                                          await navigator.clipboard.writeText(msg.wakePrompt!);
                                          setCopiedId(`wake_${msg.id}`);
                                          setTimeout(() => setCopiedId(''), 1600);
                                        }}
                                      >
                                        <Copy size={11} />
                                        {copiedId === `wake_${msg.id}`
                                          ? tr('已复制', 'Copied')
                                          : tr('单次唤醒', 'Wake Once')}
                                      </button>
                                    </>
                                  )}

                                  {!showWakeHelper && isStalledWaiting && canManualPaste && (
                                    <button
                                      type="button"
                                      className="btn btn-sm wake-mini-btn"
                                      title={tr(
                                        '若成员端确认框阻断了自动回执，可直接把对方回复粘贴回填到群聊',
                                        'If an agent confirmation dialog blocked auto-reply, paste its reply directly here',
                                      )}
                                      onClick={() => {
                                        if (manualReplyMsgId === msg.id) {
                                          setManualReplyMsgId(null);
                                        } else {
                                          setManualReplyMsgId(msg.id);
                                          setManualReplyText('');
                                        }
                                      }}
                                    >
                                      {manualReplyMsgId === msg.id
                                        ? tr('收起', 'Hide')
                                        : tr('粘贴回复', 'Paste Reply')}
                                    </button>
                                  )}

                                  {activeRun && (
                                    <button
                                      type="button"
                                      className="btn btn-sm wake-mini-btn"
                                      title={tr(
                                        '仅跳过并取消这一条等待，立即释放该成员且不影响其他模型',
                                        'Skip and cancel only this waiting turn without affecting other models',
                                      )}
                                      onClick={async () => {
                                        try {
                                          const { run } = await api.cancelMessage(activeRun.id, msg.id);
                                          setActiveRun(run);
                                          if (manualReplyMsgId === msg.id) {
                                            setManualReplyMsgId(null);
                                            setManualReplyText('');
                                          }
                                          flash(
                                            tr(
                                              `已取消等待「${displaySenderName}」`,
                                              `Cancelled waiting for "${displaySenderName}"`,
                                            ),
                                          );
                                        } catch (err) {
                                          flash(err instanceof Error ? err.message : tr('取消失败', 'Cancel failed'));
                                        }
                                      }}
                                    >
                                      {tr('取消', 'Cancel')}
                                    </button>
                                  )}

                                  {(showWakeHelper || msg.logs.length > 0) && (
                                    <button
                                      type="button"
                                      className="wake-detail-toggle"
                                      onClick={() =>
                                        setExpandedWakeIds((prev) => ({
                                          ...prev,
                                          [msg.id]: !prev[msg.id],
                                        }))
                                      }
                                    >
                                      {wakeExpanded ? tr('收起 ▴', 'Less ▴') : tr('详情 ▾', 'Details ▾')}
                                    </button>
                                  )}
                                </div>
                              </div>

                              <LiveProgress msg={msg} />

                              {manualReplyMsgId === msg.id && (
                                <div className="wake-manual-reply">
                                  <textarea
                                    className="textarea"
                                    rows={3}
                                    placeholder={tr(
                                      `把「${displaySenderName}」的回复直接粘贴到这里，点右侧提交即可进入正式对话...`,
                                      `Paste "${displaySenderName}"'s reply here and submit to post it into the chat...`,
                                    )}
                                    value={manualReplyText}
                                    onChange={(e) => setManualReplyText(e.target.value)}
                                  />
                                  <div className="wake-manual-reply-actions">
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      onClick={() => {
                                        setManualReplyMsgId(null);
                                        setManualReplyText('');
                                      }}
                                    >
                                      {tr('取消', 'Cancel')}
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-primary btn-sm"
                                      disabled={submittingManualReply || !manualReplyText.trim()}
                                      onClick={async () => {
                                        if (!manualReplyText.trim()) return;
                                        setSubmittingManualReply(true);
                                        try {
                                          await api.submitAgentReply(msg.senderId, {
                                            taskId: msg.bridgeTaskId,
                                            content: manualReplyText.trim(),
                                          });
                                          setManualReplyMsgId(null);
                                          setManualReplyText('');
                                          flash(
                                            tr(
                                              `已提交「${displaySenderName}」的回复`,
                                              `Submitted reply from "${displaySenderName}"`,
                                            ),
                                          );
                                        } catch (err) {
                                          flash(
                                            err instanceof Error
                                              ? err.message
                                              : tr('提交回复失败', 'Failed to submit reply'),
                                          );
                                        } finally {
                                          setSubmittingManualReply(false);
                                        }
                                      }}
                                    >
                                      {submittingManualReply
                                        ? tr('提交中…', 'Submitting…')
                                        : tr('提交到正式对话', 'Post to Chat')}
                                    </button>
                                  </div>
                                </div>
                              )}

                              {wakeExpanded && (
                                <div className="wake-detail-drawer">
                                  {showWakeHelper && !manualClient && (
                                    <div className="wake-detail-note">
                                      {isBridgeAgent ? (
                                        <span>
                                          {isEn ? (
                                            <>
                                              Click "Copy Prompt" to include the question and reply path (<code>chatroom-bridge\{msg.senderId}\replies\</code>); once written, it enters the chat within 1s.
                                            </>
                                          ) : (
                                            <>
                                              点「复制本轮问题」直接带上问题与回执路径（<code>chatroom-bridge\{msg.senderId}\replies\</code>），不要求后台轮询；对方写完文件 1 秒自动进入正式对话。
                                            </>
                                          )}
                                        </span>
                                      ) : (
                                        <span>
                                          {isEn ? (
                                            <>
                                              {displaySenderName} is not currently on live standby. Send the <strong>Standby</strong> prompt to restore 0-token auto-reply.
                                            </>
                                          ) : (
                                            <>
                                              {displaySenderName} 当前未挂起「⚡ 监听待命」。发送<strong>保活指令</strong>即可恢复 0 token 自动秒回。
                                            </>
                                          )}
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        className="wake-diag-link"
                                        onClick={() => setShowTroubleshoot(true)}
                                      >
                                        {tr('排障中心 →', 'Troubleshoot →')}
                                      </button>
                                    </div>
                                  )}
                                  {showWakeHelper && !manualClient && (
                                    <div className="wake-code">
                                      {isBridgeAgent && msg.bridgeDirectPrompt
                                        ? msg.bridgeDirectPrompt
                                        : msg.wakePrompt}
                                    </div>
                                  )}
                                  {msg.logs.length > 0 && (
                                    <div className="log-box">{msg.logs.join('\n')}</div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })()}
              </>
            )}

            {/* Inline Human Approval Card */}
            {isWaitingApproval && activeRun && (
              <div className="studio-approval-card compact-review">
                <div className="inline-approval-head">
                  <div className="review-title">
                    <Hand size={16} />
                    <strong>{tr('等待人工拍板', 'Awaiting Approval')}</strong>
                    {waitingGates.length > 1 ? (
                      <select
                        className="select approval-gate-pick" disabled={approvalBusy}
                        value={approvalGateId ?? ''}
                        onChange={(e) => setPickedGateId(e.target.value)}
                        title={tr('有多个拍板同时在等，选择要处理的一个', 'Several gates are waiting; pick one')}
                      >
                        {waitingGates.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.title}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="muted-sm">
                        {waitingGates[0]?.title === '人工拍板' ? null : waitingGates[0]?.title}
                      </span>
                    )}
                    {waitingGates.length > 1 && (
                      <span className="muted-sm">
                        {tr(`共 ${waitingGates.length} 个在等`, `${waitingGates.length} waiting`)}
                      </span>
                    )}
                  </div>
                  <div className="review-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={approvalBusy}
                      onClick={() => setReviewKey(approvalKey)}
                    >
                      {tr('对比方案', 'Compare')}
                    </button>
                    <button type="button" className="btn btn-sm" disabled={approvalBusy}
                      aria-expanded={notesOpen} aria-controls="inline-review-notes"
                      onClick={() => {
                        setNotesKey(notesOpen ? null : approvalKey);
                        if (!notesOpen) requestAnimationFrame(() => {
                          const el = notesRef.current;
                          el?.focus({ preventScroll: true });
                          el?.parentElement?.scrollIntoView({ block: 'nearest' });
                        });
                      }}>
                      {inlineFeedback.trim() ? tr('已填意见', 'Notes added') : tr('意见与打回', 'Notes / reject')}
                      <ChevronDown size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ink btn-sm" disabled={approvalBusy}
                      onClick={() =>
                        void handleApproval({
                          decision: 'approved',
                          feedback: inlineFeedback,
                        })
                      }
                    >
                      <CheckCircle2 size={13} />
                      {tr('拍板通过', 'Approve')}
                    </button>
                  </div>
                </div>
                <div id="inline-review-notes" hidden={!notesOpen}>
                  <textarea ref={notesRef} rows={1} disabled={approvalBusy} aria-label={tr('审批意见', 'Review notes')}
                    className="input"
                    style={{ marginTop: 10 }}
                    placeholder={tr(
                      '填写审批意见（打回时必填）',
                      'Optional notes; add revision instructions if rejecting...',
                    )}
                    value={inlineFeedback}
                    onChange={(e) => setInlineFeedback(e.target.value)}
                  />

                  <div className="review-notes-controls">
                    <span className="review-hint">{inlineFeedback.trim()
                      ? tr('意见将随决定提交', 'Notes included')
                      : tr('打回需填写意见', 'Notes required to reject')}</span>
                    <button
                      type="button"
                      className="btn btn-sm" disabled={approvalBusy || !inlineFeedback.trim()}
                      onClick={() =>
                        void handleApproval({
                          decision: 'rejected',
                          feedback: inlineFeedback,
                        })
                      }
                    >
                      <RotateCcw size={12} />
                      {tr('打回重议', 'Reject & Redo')}
                    </button>
                  </div>
                </div>
              </div>
            )}

          </div>
        </div>

        <SelectionQuote feed={feedRef} notify={flash} onQuote={(id, text, instruction) => {
          const msg = messages.find(m => m.id === id);
          if (!msg || msg.retracted || msg.status === 'streaming') return;
          const sender = msg.role === 'user' ? tr('我', 'Me') : authorLabel(msg,memberProfileMap[msg.senderId]?.name || msg.senderName);
          beginQuote(msg, sender, text, instruction);
        }} />
        <FeedNavigation key={activeRun?.id || 'fresh'} feed={feedRef} messages={messages} fresh={isFreshRoom} />
        </MessageSearch>

        {/* Floating Pill Composer (Claude / Codex / Antigravity signature!) */}
        <footer className="studio-composer-dock">
          {activeRun?.collab?.status === 'active' && activeRun.collab.filesChanged > 0 && (
            <CollabBar runId={activeRun.id} collab={activeRun.collab} onRun={setActiveRun} />
          )}
          <div
            className={`studio-composer-card ${composerPulse ? 'is-focus-pulse' : ''}`}
            data-writing={expandedDraft}
            ref={composerCardRef}
            style={composerSize.w ? { maxWidth: composerSize.w } : undefined}
          >
            <div
              className="composer-resize is-top"
              title={tr('拖动调整输入框最低高度，双击恢复默认', 'Drag to set the minimum height; double-click to reset')}
              onPointerDown={startComposerResize('top')}
              onDoubleClick={() => setComposerSize((s) => ({ ...s, h: undefined }))}
            />
            <div
              className="composer-resize is-left"
              title={tr('拖动调整输入框宽度，双击恢复默认', 'Drag to resize the input width; double-click to reset')}
              onPointerDown={startComposerResize('left')}
              onDoubleClick={() => setComposerSize((s) => ({ ...s, w: undefined }))}
            />
            <div
              className="composer-resize is-right"
              title={tr('拖动调整输入框宽度，双击恢复默认', 'Drag to resize the input width; double-click to reset')}
              onPointerDown={startComposerResize('right')}
              onDoubleClick={() => setComposerSize((s) => ({ ...s, w: undefined }))}
            />
            {showRinne && !isFreshRoom && (
              <RinneMascot
                variant="dock"
                state={rinneMood}
                line={rinneLine}
                badge={rinneMissed > 0 && !rinneOpen}
                onClick={() => setRinneOpen((v) => !v)}
              />
            )}
            <input
              ref={composerFileInputRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                void handleAttachFiles(e.target.files);
                e.target.value = '';
              }}
            />

            {/* Claude / Antigravity Style '+' Attachment Popover */}
            {attachMenuMode !== 'closed' && (
              <div className="attach-popover">
                {attachMenuMode === 'menu' && (
                  <div className="attach-menu-list">
                    {!!roomFiles.length&&<button className="attach-menu-item" type="button" onClick={()=>setAttachMenuMode('shared')}>
                      <Paperclip size={14}/><div className="attach-menu-text"><span>{tr('会话附件','Shared files')} · {roomFiles.length}</span>
                      <small>{tr('复用已发送的文件副本','Reuse a previously sent copy')}</small></div></button>}
                    <button
                      type="button"
                      className="attach-menu-item"
                      onClick={() => {
                        setAttachMenuMode('closed');
                        composerFileInputRef.current?.click();
                      }}
                    >
                      <Paperclip size={14} />
                      <div className="attach-menu-text">
                        <span>{tr('上传本地文件或图片', 'Upload Local Files or Images')}</span>
                        <small>{tr('每次最多 8 个，单个不超过 15 MB，支持拖入或粘贴', 'Up to 8 files, 15 MB each. Drop or paste.')}</small>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="attach-menu-item"
                      onClick={() => {
                        setWsFileQuery('');
                        void openWorkspaceFilePicker('');
                      }}
                    >
                      <FileCode2 size={14} />
                      <div className="attach-menu-text">
                        <span>{tr('引用工作区文件或代码树', 'Attach workspace file or tree')}</span>
                        <small>
                          {tr(
                            `从当前目录「${repoPath.split(/[/\\]/).filter(Boolean).pop() || repoPath}」快速选择`,
                            `Pick quickly from "${repoPath.split(/[/\\]/).filter(Boolean).pop() || repoPath}"`,
                          )}
                        </small>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="attach-menu-item"
                      onClick={() => setAttachMenuMode('snippet')}
                    >
                      <FileText size={14} />
                      <div className="attach-menu-text">
                        <span>{tr('粘贴长文本 / 代码片段', 'Paste Long Text / Code Snippet')}</span>
                        <small>{tr('收起为独立文件卡片，保持输入框整洁', 'Collapse into a clean attachment card')}</small>
                      </div>
                    </button>
                  </div>
                )}

                {attachMenuMode==='shared'&&<div className="attach-subpanel">
                  <div className="attach-subhead"><button className="mini-icon-btn" type="button" aria-label={tr('返回','Back')} onClick={()=>setAttachMenuMode('menu')}><ChevronLeft size={14}/></button>
                    {tr('会话附件 · 最近发送在前','Shared files · newest first')}</div>
                  <div className="attach-ws-list">{roomFiles.map(a=><button type="button" key={a.id} className="attach-ws-row" disabled={uploadingFiles||pendingAttachments.some(p=>p.id===a.id)} onClick={()=>void reuseFile(a.id)}>
                    <span className="attach-ws-path">{a.workspaceFile||a.name}</span><span className="att-size">{formatFileSize(a.size)}</span>
                  </button>)}</div></div>}
                {attachMenuMode === 'workspace' && (
                  <div className="attach-subpanel">
                    <div className="attach-subhead">
                      <button
                        type="button"
                        className="mini-icon-btn"
                        onClick={() => setAttachMenuMode('menu')}
                        title={tr('返回', 'Back')}
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <span>{tr('引用工作区文件', 'Reference Workspace File')}</span>
                      <button
                        type="button"
                        className="mini-icon-btn"
                        style={{ marginLeft: 'auto' }}
                        onClick={() => setAttachMenuMode('closed')}
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <div className="attach-search-wrap">
                      <Search size={13} />
                      <input
                        className="attach-search-input"
                        autoFocus
                        maxLength={160} placeholder={searchBody?tr('输入代码或关键词','Search code'):tr('搜索文件名或路径...', 'Search file name or path...')}
                        value={wsFileQuery}
                        onChange={(e) => {
                          const v = e.target.value;
                          setWsFileQuery(v);
                          void openWorkspaceFilePicker(v,searchBody);
                        }}
                      />
                    </div>
                    <div style={{padding:'3px 10px 7px',display:'flex',gap:8,alignItems:'center'}}>
                      <label style={{fontSize:12}}><input type="checkbox" checked={searchBody} onChange={e=>void openWorkspaceFilePicker(wsFileQuery,e.target.checked)}/>{tr('搜正文','Search contents')}</label>
                      <button type="button" className="btn btn-sm" disabled={loadingWsFiles||!wsFiles.length} onClick={()=>{
                        const files=wsFiles.filter(f=>!/(^|\/)(\.|node_modules\/)|(?:password|credentials|secret|private[-_]?key)/i.test(f.relPath));
                        setSnippetTitle('代码树.txt');
                        setSnippetText('工作区目录快照（仅路径，最多 250 项，不含文件内容）\n'+files.map(f=>f.relPath).join('\n'));
                        setAttachMenuMode('snippet');
                      }}>{tr('预览并附上代码树','Preview file tree')}</button>
                    </div>
                    <div className="attach-ws-list">
                      {limitedSearch&&<small>{tr('仅显示部分结果，已限制扫描范围','Limited scan · partial results')}</small>}
                      {loadingWsFiles ? (
                        <div className="ap-ws-loading">
                          <div className="ap-ws-loading-head">
                            <AppleSpinner size={12} />
                            <span>{tr('扫描工作区文件...', 'Scanning workspace...')}</span>
                          </div>
                          <AppleSkeletonList rows={4} />
                        </div>
                      ) : wsFiles.length === 0 ? (
                        <div className="attach-ws-empty">{searchBody&&!wsFileQuery.trim()?tr('输入关键词，搜索本地代码','Enter a keyword'):tr('未找到匹配文件', 'No matching files')}</div>
                      ) : (
                        wsFiles.map((f) => (
                          <button
                            key={f.absPath}
                            type="button"
                            className="attach-ws-row"
                            onClick={() => void handleAttachWorkspaceFile(f.absPath)}
                          >
                            <span className="att-ext-pill">{f.ext || 'FILE'}</span>
                            <span className="attach-ws-path" title={f.relPath}>
                              {f.relPath}{f.line&&<> · L{f.line}<small style={{display:'block',overflow:'hidden',textOverflow:'ellipsis',opacity:.8}} title={f.snippet}>{f.snippet}</small></>}
                            </span>
                            <span className="att-size">{formatFileSize(f.size)}</span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {attachMenuMode === 'snippet' && (
                  <div className="attach-subpanel">
                    <div className="attach-subhead">
                      <button
                        type="button"
                        className="mini-icon-btn"
                        onClick={() => setAttachMenuMode('menu')}
                        title={tr('返回', 'Back')}
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <span>{tr('粘贴长文本 / 代码片段', 'Paste Long Text / Code Snippet')}</span>
                      <button
                        type="button"
                        className="mini-icon-btn"
                        style={{ marginLeft: 'auto' }}
                        onClick={() => setAttachMenuMode('closed')}
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <input
                      className="input"
                      style={{ marginBottom: 7 }}
                      placeholder={tr('片段名称（可选），如 error.log 或 spec.md', 'Optional title, e.g. error.log or spec.md')}
                      value={snippetTitle}
                      onChange={(e) => setSnippetTitle(e.target.value)}
                    />
                    <textarea
                      className="textarea"
                      autoFocus
                      rows={5}
                      placeholder={tr('在此粘贴报错日志、代码或文档内容...', 'Paste error logs, code, or document text here...')}
                      value={snippetText}
                      onChange={(e) => setSnippetText(e.target.value)}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 8 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setAttachMenuMode('closed')}
                      >
                        {tr('取消', 'Cancel')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ink btn-sm"
                        disabled={!snippetText.trim() || uploadingFiles}
                        onClick={() => void handleAddSnippetAttachment()}
                      >
                        {tr('添加为附件', 'Attach')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {mentionQuery !== null && mentionCandidates.length > 0 && (
              <div ref={suggestionRef} id="draft-options" className="mention-popover" role="listbox" aria-label={tr('选择成员', 'Members')}>
                {mentionCandidates.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option" id={`draft-option-${idx}`} aria-selected={idx === mentionIndex}
                    className={`mention-option ${idx === mentionIndex ? 'active' : ''}`}
                    tabIndex={-1}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => insertMentionFromPopup(item)}
                  >
                    {item.isAll ? (
                      <span className="at-dot" style={{ background: item.color }} />
                    ) : (
                      <MemberAvatar
                        name={item.name}
                        avatar={item.avatar}
                        color={item.color}
                        size={18}
                        radius={5}
                      />
                    )}
                    <span>@{labelFor(item.id,item.name)}{item.isAll && hasDirectOnly ? tr('（不含桌面客户端）',' (excludes desktop clients)') : ''}</span>
                  </button>
                ))}
              </div>
            )}

            {slashQuery !== null && slashSkillCandidates.length > 0 && (
              <div ref={suggestionRef} id="draft-options" className="mention-popover slash-popover" role="listbox" aria-label={tr('快捷指令', 'Commands')}>
                {slashSkillCandidates.map((item, idx) => (
                  <button
                    key={`${item.kind}_${item.id}`}
                    type="button"
                    role="option" id={`draft-option-${idx}`} aria-selected={idx === slashIndex}
                    className={`mention-option ${idx === slashIndex ? 'active' : ''}`}
                    tabIndex={-1}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => applySlashCandidate(item)}
                  >
                    {item.kind === 'skill' ? (
                      <Sparkles size={13} style={{ flexShrink: 0, color: 'var(--text-muted)' }} />
                    ) : item.kind === 'template' ? (
                      <Clock size={13} style={{ flexShrink: 0, color: 'var(--text-muted)' }} />
                    ) : (
                      <Play size={13} style={{ flexShrink: 0, color: '#10b981' }} />
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span>{item.name}</span>
                        {item.kind === 'skill' && item.trigger && (
                          <code className="wb-code-tag">{item.trigger}</code>
                        )}
                      </div>
                      <div className="slash-desc">{item.desc}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {showQuickExtMenu && (
              <div className="quick-ext-popover">
                <div className="thinking-popover-head">
                  <span>{tr('快捷扩展（随点随用 · 无需离开聊天）', 'Quick Extensions (instant use)')}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="quick-ext-manage-link"
                      onClick={() => {
                        setShowQuickExtMenu(false);
                        setWorkbenchTab('installed');
                      }}
                    >
                      {tr('全部管理 →', 'Manage All →')}
                    </button>
                    <button
                      type="button"
                      className="mini-icon-btn"
                      onClick={() => setShowQuickExtMenu(false)}
                    >
                      ×
                    </button>
                  </div>
                </div>

                {/* Quick Skills & Templates */}
                <div className="qext-section">
                  <div className="qext-label">{tr('一键填入技能 / 模板（也可直接打 / 唤起）', 'Insert Skill / Template (or type /)')}</div>
                  <div className="qext-chips">
                    {workbench.skills
                      .filter((s) => s.enabled && !s.autoInject)
                      .map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          className="qext-chip"
                          title={s.description}
                          onClick={() => {
                            setInput((prev) => (prev.trim() ? `${prev.trimEnd()}\n${s.prompt}` : s.prompt));
                            setShowQuickExtMenu(false);
                            requestAnimationFrame(() => textareaRef.current?.focus());
                          }}
                        >
                          <Sparkles size={11} />
                          <span>{s.name}</span>
                        </button>
                      ))}
                    {workbench.templates.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className="qext-chip"
                        title={t.description}
                        onClick={() => {
                          setShowQuickExtMenu(false);
                          if (t.mode === 'workflow') {
                            setInput(t.prompt);
                            requestAnimationFrame(() => textareaRef.current?.focus());
                          } else {
                            void handleSend('chat', t.prompt);
                          }
                        }}
                      >
                        <Play size={10} />
                        <span>{t.name}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quick CLI Plugins */}
                {workbench.plugins.some((p) => p.kind === 'cli_tool') && (
                  <div className="qext-section">
                    <div className="qext-label">{tr('一键运行本地工具并将结果贴入输入框', 'Run local CLI tool and insert output')}</div>
                    <div className="qext-chips">
                      {workbench.plugins
                        .filter((p) => p.kind === 'cli_tool')
                        .map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            className="qext-chip"
                            disabled={runningQuickPluginId === p.id}
                            onClick={() => void handleRunPluginIntoComposer(p.id, p.name)}
                          >
                            {runningQuickPluginId === p.id ? (
                              <Loader2 size={11} className="spin" />
                            ) : (
                              <Terminal size={11} />
                            )}
                            <span>{p.name}</span>
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                {/* Quick Context Toggles */}
                <div className="qext-section">
                  <div className="qext-label">{tr('当前对话自动注入开关（点击切换）', 'Auto-inject context toggles')}</div>
                  <div className="qext-chips">
                    {workbench.skills
                      .filter((s) => s.autoInject)
                      .map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          className={`qext-toggle ${s.enabled ? 'on' : ''}`}
                          onClick={() => {
                            const skills = workbench.skills.map((x) =>
                              x.id === s.id ? { ...x, enabled: !x.enabled } : x,
                            );
                            void handleSaveWorkbench({ ...workbench, skills });
                          }}
                        >
                          <span className={`presence-dot ${s.enabled ? 'idle' : 'offline'}`} />
                          <span>
                            {tr('技能：', 'Skill: ')}{s.name}
                            {s.targetMemberIds && s.targetMemberIds.length > 0
                              ? tr(`（仅${s.targetMemberIds.length}人）`, ` (${s.targetMemberIds.length} only)`)
                              : ''}
                          </span>
                        </button>
                      ))}
                    {workbench.knowledge.map((k) => (
                      <button
                        key={k.id}
                        type="button"
                        className={`qext-toggle ${k.pinned ? 'on' : ''}`}
                        onClick={() => {
                          const knowledge = workbench.knowledge.map((x) =>
                            x.id === k.id ? { ...x, pinned: !x.pinned } : x,
                          );
                          void handleSaveWorkbench({ ...workbench, knowledge });
                        }}
                      >
                        <span className={`presence-dot ${k.pinned ? 'idle' : 'offline'}`} />
                        <span>{tr('资料：', 'Doc: ')}{k.title}</span>
                      </button>
                    ))}
                    {workbench.plugins
                      .filter((p) => p.kind !== 'cli_tool')
                      .map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className={`qext-toggle ${p.enabled ? 'on' : ''}`}
                          onClick={() => {
                            const plugins = workbench.plugins.map((x) =>
                              x.id === p.id ? { ...x, enabled: !x.enabled } : x,
                            );
                            void handleSaveWorkbench({ ...workbench, plugins });
                          }}
                        >
                          <span className={`presence-dot ${p.enabled ? 'idle' : 'offline'}`} />
                          <span>{p.name}</span>
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            )}

            {showThinkingMenu && activeMembers.length > 0 && (
              <div className="thinking-popover">
                <div className="thinking-popover-head">
                  <span>{tr('各模型思考程度（即时生效）', 'Reasoning Effort (Immediate)')}</span>
                  <button
                    type="button"
                    className="mini-icon-btn"
                    onClick={() => setShowThinkingMenu(false)}
                  >
                    ×
                  </button>
                </div>
                {activeMembers.map((m) => (
                  <div key={m.id} className="thinking-row">
                    <div className="thinking-member">
                      <MemberAvatar
                        name={m.name}
                        avatar={m.avatar}
                        color={m.color}
                        size={18}
                        radius={5}
                      />
                      <span className="thinking-member-name">{labelFor(m.id,m.name)}</span>
                    </div>
                    <div className="thinking-seg">
                      {m.thinkingOptions.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          title={opt.label}
                          className={m.thinkingLevel === opt.value ? 'active' : ''}
                          onClick={() => void handleSetThinkingLevel(m, opt.value)}
                        >
                          {opt.shortLabel}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {showRelayMenu && (
              <div className="relay-popover">
                <div className="thinking-popover-head">
                  <span>{tr('多人聊天方式', 'Group conversation')}</span>
                  <button
                    type="button"
                    className="mini-icon-btn"
                    onClick={() => setShowRelayMenu(false)}
                  >
                    ×
                  </button>
                </div>
                <div className="relay-presets" role="group" aria-label={tr('发言方式','Speaking order')}>
                  {conversationOptions.map(opt=>(
                    <button key={opt.id} type="button" aria-pressed={conversationMode===opt.id}
                      className={conversationMode===opt.id ? 'relay-preset-btn active' : 'relay-preset-btn'}
                      onClick={()=>{
                        setConversationMode(opt.id);
                        localStorage.setItem('ag_conversation_mode',opt.id);
                      }}>{opt.label}</button>
                  ))}
                </div>
                <div className="relay-hint-note" aria-live="polite">{conversationChoice.hint}</div>
                {conversationMode === 'free' && (
                  <label style={{display:'flex',alignItems:'center',gap:6,fontSize:12}}>
                    <input type="checkbox" disabled={!autoRelayRounds} checked={!!autoRelayRounds && publicFollowUp}
                      onChange={e=>setPublicFollowUp(e.target.checked)} />
                    {tr('错过公共消息时自动补充一次（额外调用）','Follow up on missed replies (extra call)')}
                  </label>
                )}
                <strong style={{fontSize:12}}>{tr('额外接力上限','Additional relay limit')}</strong>
                <div className="relay-presets">
                  {[
                    { value: 0, label: tr('关闭 (单轮)', 'Off (1-turn)') },
                    { value: 2, label: tr('2 轮', '2 rounds') },
                    { value: 4, label: tr('4 轮', '4 rounds') },
                    { value: 6, label: tr('6 轮', '6 rounds') },
                    { value: 10, label: tr('10 轮', '10 rounds') },
                    { value: -1, label: tr('∞ 无限', '∞ Unlimited') },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`relay-preset-btn ${autoRelayRounds === opt.value ? 'active' : ''} ${opt.value === -1 ? 'is-infinite' : ''}`}
                      onClick={() => {
                        setAutoRelayRounds(opt.value);
                        flash(
                          opt.value === -1
                            ? tr('已开启 ∞ 无限互聊接力（可随时点红色停止按钮叫停）', 'Unlimited auto-relay enabled (click red Stop anytime)')
                            : opt.value === 0
                              ? tr('已关闭 AI 自动互聊接力（单轮模式）', 'Auto-relay off (single-turn mode)')
                              : tr(`已设置 AI 自动互聊上限：${opt.value} 轮`, `Auto-relay limit set to ${opt.value} rounds`),
                        );
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <div className="relay-custom-row">
                  <span className="relay-custom-label">{tr('自定义轮数', 'Custom')}</span>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    className="relay-custom-input"
                    value={customRelayInput}
                    onChange={(e) => setCustomRelayInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const n = Math.floor(Number(customRelayInput));
                        if (Number.isFinite(n) && n >= 1 && n <= 999) {
                          setAutoRelayRounds(n);
                          flash(tr(`已设置 AI 自动互聊上限：${n} 轮`, `Auto-relay limit set to ${n} rounds`));
                        }
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 26, fontSize: 11 }}
                    onClick={() => {
                      const n = Math.floor(Number(customRelayInput));
                      if (Number.isFinite(n) && n >= 1 && n <= 999) {
                        setAutoRelayRounds(n);
                        flash(tr(`已设置 AI 自动互聊上限：${n} 轮`, `Auto-relay limit set to ${n} rounds`));
                      } else {
                        flash(tr('请输入 1 到 999 之间的整数', 'Enter an integer between 1 and 999'));
                      }
                    }}
                  >
                    {tr('应用', 'Apply')}
                  </button>
                </div>
                <div className="relay-hint-note">
                  {conversationMode === 'free'
                    ? autoRelayRounds === 0
                      ? tr('接单时同步最近公共消息。单轮模式下，生成期间的新消息留到下次发言时读取。','Sync on pickup. In single-round mode, later messages are read next time.')
                      : tr('接单时同步最近公共消息。开启补充后，未收到点名时，错过消息的成员可自动补充一次，计入额外接力上限并消耗额度。','Sync on pickup. If enabled and no mentions, each member who missed a reply may follow up once, using relay budget and quota.')
                    : conversationMode !== 'auto'
                    ? tr('适用于点名两人及以上的纯文字聊天。更改从下一条消息生效，可随时停止。','For text chats with two or more recipients. Changes apply to the next message. Stop anytime.')
                    : autoRelayRounds === -1
                    ? tr(
                        '⚡ 无限模式：模型只要在回复中互相 @对方就会持续接力，直到不再 @任何人，或随时点击右下角红色「停止」按钮立刻叫停。',
                        '⚡ Unlimited: models keep relaying whenever they @mention another online member until they stop or you click Stop.',
                      )
                    : autoRelayRounds > 0
                      ? tr(
                          `模型回复正文里 @其他在线成员 时自动接力下一轮（最多 ${autoRelayRounds} 轮），对话期间可随时点停止中断。`,
                          `Models auto-relay when they @mention other online members (up to ${autoRelayRounds} rounds). Click Stop anytime.`,
                        )
                      : tr(
                          '当前为单轮模式：仅响应你发送的消息，AI 之间不会自动接力。',
                          'Single-turn mode: models reply to your message without auto-relaying to each other.',
                        )}
                </div>
              </div>
            )}

            {showComposerWfMenu && (() => {
              const q = composerWfQuery.trim().toLowerCase();
              const filtered = q
                ? workflowTemplates.filter(
                    (t) =>
                      t.name.toLowerCase().includes(q) ||
                      (t.description || '').toLowerCase().includes(q),
                  )
                : workflowTemplates;
              const customList = filtered.filter((t) => !t.builtin);
              const builtinList = filtered.filter((t) => t.builtin);
              const activeStepCount = workflow
                ? workflow.nodes.filter((n) => n.kind !== 'human_input' && n.enabled !== false).length
                : 0;
              const hasTaskPayload = Boolean(input.trim() || pendingAttachments.length > 0);
              const renderTplRow = (tpl: WorkflowPresetTemplate) => {
                const isActive = workflow?.id === tpl.id;
                const stepsCount = tpl.workflow.nodes.filter(
                  (n) => n.kind !== 'human_input' && n.enabled !== false,
                ).length;
                const confirmingDel = composerWfConfirmDelId === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    className={`cwf-item ${isActive ? 'is-active' : ''}`}
                    onClick={() => {
                      if (confirmingDel) return;
                      void handleApplyWorkflowTemplate(tpl.id);
                    }}
                    title={tpl.description || tpl.name}
                  >
                    <div className="cwf-item-main">
                      <span className={`cwf-item-check ${isActive ? 'is-active' : ''}`}>
                        {isActive ? <Check size={12} /> : <GitBranch size={11} />}
                      </span>
                      <div className="cwf-item-text">
                        <div className="cwf-item-title-row">
                          <span className="cwf-item-name">{tpl.name}</span>
                          {tpl.builtin && <span className="cwf-badge">{tr('内置', 'Built-in')}</span>}
                        </div>
                        {tpl.description && <span className="cwf-item-desc">{tpl.description}</span>}
                      </div>
                    </div>
                    <div className="cwf-item-right" onClick={(e) => e.stopPropagation()}>
                      <span className="cwf-step-pill">{stepsCount} {tr('步', 'steps')}</span>
                      {tpl.builtin ? (
                        <button
                          type="button"
                          className="cwf-row-icon-btn"
                          title={tr('复制为可编辑自定义工作流', 'Duplicate as editable custom workflow')}
                          onClick={() => {
                            void handleSaveAsWorkflowTemplate(
                              `${tpl.name}（副本）`,
                              tpl.description || '',
                              tpl.workflow,
                            );
                          }}
                        >
                          <Copy size={12} />
                        </button>
                      ) : confirmingDel ? (
                        <div className="cwf-del-confirm">
                          <button
                            type="button"
                            className="cwf-del-yes"
                            onClick={() => {
                              setComposerWfConfirmDelId(null);
                              void handleDeleteWorkflowTemplate(tpl.id);
                            }}
                          >
                            {tr('确认', 'Delete')}
                          </button>
                          <button
                            type="button"
                            className="cwf-del-no"
                            onClick={() => setComposerWfConfirmDelId(null)}
                          >
                            {tr('取消', 'Cancel')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="cwf-row-icon-btn is-danger"
                          title={tr('删除此自定义工作流', 'Delete custom workflow')}
                          onClick={() => setComposerWfConfirmDelId(tpl.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              };

              return (
                <div className="composer-wf-popover">
                  <div className="cwf-head">
                    <div className="cwf-head-title">
                      <GitBranch size={14} />
                      <span>{isSimpleMode ? tr('步骤流快捷面板', 'Steps Quick Menu') : tr('工作流快捷面板', 'Workflow Quick Menu')}</span>
                    </div>
                    <button
                      type="button"
                      className="mini-icon-btn"
                      onClick={() => {
                        setShowComposerWfMenu(false);
                        setComposerWfConfirmDelId(null);
                      }}
                      title={tr('关闭', 'Close')}
                    >
                      ×
                    </button>
                  </div>

                  {/* Active workflow & immediate Run CTA */}
                  <div className="cwf-current-card">
                    <div className="cwf-current-info">
                      <div className="cwf-current-eyebrow">
                        <span>{tr('当前工作流', 'Active workflow')}</span>
                        <span className="cwf-step-pill">{activeStepCount} {tr('步', 'steps')}</span>
                        {pendingAttachments.length > 0 && (
                          <span className="cwf-att-pill">
                            <Paperclip size={10} />
                            {pendingAttachments.length}
                          </span>
                        )}
                      </div>
                      <div className="cwf-current-name">{workflow?.name || tr('未命名工作流', 'Untitled')}</div>
                    </div>
                    <div className="cwf-current-btns">
                      {!isSimpleMode && hasTaskPayload && (
                        <button
                          type="button"
                          className="cwf-dry-btn"
                          disabled={Boolean(preflightBusy)}
                          title={tr('演练预跑（不调用真实模型，仅验证步骤链路）', 'Dry-run to verify graph without calling models')}
                          onClick={() => {
                            setShowComposerWfMenu(false);
                            void handleRunWorkflow(undefined, true);
                          }}
                        >
                          <Clock size={12} />
                          <span>{tr('演练', 'Dry-run')}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className={`cwf-run-btn ${hasTaskPayload ? '' : 'is-needs-input'}`}
                        disabled={Boolean(preflightBusy)}
                        onClick={() => {
                          if (!hasTaskPayload) {
                            setShowComposerWfMenu(false);
                            focusMainComposer();
                            flash(tr('请先在输入框输入任务或上传附件，再运行工作流', 'Enter a task or attach files first to run the workflow'));
                            return;
                          }
                          setShowComposerWfMenu(false);
                          void handleRunWorkflow();
                        }}
                      >
                        <Play size={12} fill="currentColor" />
                        <span>{preflightBusy ? tr('检查中…', 'Checking…') : tr('开始运行', 'Run')}</span>
                      </button>
                    </div>
                  </div>

                  {/* Quick workflow utility actions */}
                  <div className="cwf-actions">
                    <button
                      type="button"
                      className={`cwf-action-btn ${showCanvas ? 'is-active' : ''}`}
                      onClick={() => {
                        setShowComposerWfMenu(false);
                        if (showCanvas) closeRightSplitPane();
                        else openWorkflowCanvas();
                      }}
                    >
                      <Layers size={13} />
                      <span>
                        {showCanvas
                          ? isSimpleMode
                            ? tr('收起步骤', 'Hide Steps')
                            : tr('收起画布', 'Hide Canvas')
                          : isSimpleMode
                            ? tr('编辑步骤', 'Edit Steps')
                            : tr('打开画布', 'Open Canvas')}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="cwf-action-btn"
                      disabled={activeMemberIds.length === 0}
                      title={
                        activeMemberIds.length > 0
                          ? tr(`按当前 ${activeMemberIds.length} 位在线成员自动分配步骤模型`, `Auto-assign ${activeMemberIds.length} online models to steps`)
                          : tr('暂无在线成员可分配', 'No online models available')
                      }
                      onClick={() => void handleAutoAssignWorkflowModels()}
                    >
                      <Zap size={13} />
                      <span>{tr('自动配模型', 'Auto-assign')}</span>
                    </button>
                    <button
                      type="button"
                      className="cwf-action-btn"
                      onClick={() => {
                        setShowComposerWfMenu(false);
                        void handleCreateBlankCanvas();
                      }}
                    >
                      <Plus size={13} />
                      <span>{tr('新建空白', 'New Blank')}</span>
                    </button>
                    <button
                      type="button"
                      className={`cwf-action-btn ${composerWfAiOpen ? 'is-active' : ''}`}
                      onClick={() => setComposerWfAiOpen((v) => !v)}
                    >
                      <Sparkles size={13} />
                      <span>{tr('AI 生成', 'AI Build')}</span>
                    </button>
                  </div>

                  {/* Inline 1-sentence AI workflow generator */}
                  {composerWfAiOpen && (
                    <div className="cwf-ai-box">
                      <input
                        type="text"
                        className="cwf-ai-input"
                        placeholder={tr('一句话描述流程，如：双模型起草 → 互评 → 人工拍板', 'Describe a workflow, e.g. Draft → Review → Human Gate')}
                        value={composerWfAiPrompt}
                        disabled={composerWfAiBusy}
                        onChange={(e) => setComposerWfAiPrompt(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && composerWfAiPrompt.trim() && !composerWfAiBusy) {
                            e.preventDefault();
                            setComposerWfAiBusy(true);
                            void handleGenerateWorkflowFromPrompt(composerWfAiPrompt).finally(() => {
                              setComposerWfAiBusy(false);
                              setComposerWfAiPrompt('');
                              setComposerWfAiOpen(false);
                            });
                          }
                        }}
                      />
                      {composerWfAiBusy ? (
                        <button
                          type="button"
                          className="cwf-ai-go is-cancel"
                          onClick={() => {
                            handleCancelWorkflowGenerate();
                            setComposerWfAiBusy(false);
                          }}
                        >
                          <AppleSpinner size={11} />
                          <span>{tr('取消', 'Stop')}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="cwf-ai-go"
                          disabled={!composerWfAiPrompt.trim()}
                          onClick={() => {
                            if (!composerWfAiPrompt.trim()) return;
                            setComposerWfAiBusy(true);
                            void handleGenerateWorkflowFromPrompt(composerWfAiPrompt).finally(() => {
                              setComposerWfAiBusy(false);
                              setComposerWfAiPrompt('');
                              setComposerWfAiOpen(false);
                            });
                          }}
                        >
                          <Sparkles size={11} />
                          <span>{tr('生成', 'Build')}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Existing workflows list */}
                  <div className="cwf-list-section">
                    <div className="cwf-list-head">
                      <span>{tr(`已有工作流 (${workflowTemplates.length})`, `Workflows (${workflowTemplates.length})`)}</span>
                      {workflowTemplates.length > 4 && (
                        <div className="cwf-search-wrap">
                          <Search size={11} />
                          <input
                            type="text"
                            className="cwf-search-input"
                            placeholder={tr('搜索模板…', 'Filter…')}
                            value={composerWfQuery}
                            onChange={(e) => setComposerWfQuery(e.target.value)}
                          />
                          {composerWfQuery && (
                            <button
                              type="button"
                              className="cwf-search-clear"
                              onClick={() => setComposerWfQuery('')}
                            >
                              <X size={10} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="cwf-list">
                      {customList.length > 0 && (
                        <>
                          <div className="cwf-group-label">{tr('我的自定义', 'Custom')}</div>
                          {customList.map(renderTplRow)}
                        </>
                      )}
                      {builtinList.length > 0 && (
                        <>
                          <div className="cwf-group-label">{tr('系统内置模板', 'Built-in Templates')}</div>
                          {builtinList.map(renderTplRow)}
                        </>
                      )}
                      {customList.length === 0 && builtinList.length === 0 && (
                        <div className="cwf-empty">{tr('没有匹配的工作流', 'No matching workflows')}</div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {pendingAttachments.filter(isQuote).map(file => (
              <div className="composer-quote" key={file.id}>
                <button type="button" className="chat-quote-source" onClick={() => setPreviewAttachment(file)}
                  title={tr('预览引用', 'Preview quote')}>
                  <ReplyIcon size={15}/><strong>{file.name}</strong>
                  <span>{file.textContent?.slice(0, 180).replace(/^#{1,6}\s+|\*\*/gm, '')}</span>
                </button>
                <button type="button" className="quote-remove" aria-label={tr('取消引用', 'Remove quote')}
                  title={tr('取消引用', 'Remove quote')} onClick={() => {
                    const draft = quoteDrafts.current.get(file);
                    if (draft && input === draft.after) setInput(draft.before);
                    setPendingAttachments(prev => prev.filter(item => !isQuote(item)));
                    focusMainComposer();
                  }}><X size={15}/></button>
              </div>
            ))}
            {pendingAttachments.some(file => !isQuote(file)) && (
              <div className="composer-attachments">
                {pendingAttachments.filter(file => !isQuote(file)).map((att) => {
                  const isImg = Boolean(att.mimeType?.startsWith('image/') && att.url);
                  return (
                    <div
                      key={att.id}
                      className={`att-card ${isImg ? 'is-image' : 'is-file'}`}
                      title={att.savedPath || att.name}
                      onClick={() => setPreviewAttachment(att)}
                    >
                      <button type="button" className="attachment-preview"
                        aria-label={tr(`预览附件 ${att.name}`, `Preview ${att.name}`)} />
                      {isImg ? (
                        <img src={att.url} alt={att.name} className="att-card-img" />
                      ) : (
                        <>
                          <div className="att-card-top">
                            <span className="att-ext-pill">{getFileExtBadge(att.name)}</span>
                            <span className="att-size">{formatFileSize(att.size)}</span>
                          </div>
                          <div className="att-card-name">{att.name}</div>
                        </>
                      )}
                      <button
                        type="button"
                        className="att-card-remove"
                        title={tr('移除附件', 'Remove attachment')}
                        aria-label={tr(`移除附件 ${att.name}`, `Remove ${att.name}`)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPendingAttachments((prev) => prev.filter((x) => x.id !== att.id));
                        }}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="composer-writing">
            <textarea
              id="chat-draft"
              ref={textareaRef}
              className="studio-textarea auto-grow"
              aria-label={tr('消息输入框', 'Message')}
              aria-keyshortcuts={expandedDraft ? 'Control+Enter Meta+Enter Control+Shift+Enter Meta+Shift+Enter Escape' : 'Enter Shift+Enter Control+Shift+Enter Meta+Shift+Enter'}
              aria-autocomplete="list"
              aria-controls={menuOpen ? 'draft-options' : undefined}
              aria-activedescendant={menuOpen ? 'draft-option-' + selectedChoice : undefined}
              onBlur={() => { setMentionQuery(null); setSlashQuery(null); }}
              onSelect={e => {
                const el = e.currentTarget;
                const token = mentionQuery !== null ? '@' + mentionQuery : slashQuery !== null ? '/' + slashQuery : null;
                if (token && (el.selectionStart !== el.selectionEnd ||
                    !el.value.slice(0, el.selectionStart).endsWith(token))) {
                  setMentionQuery(null);
                  setSlashQuery(null);
                }
              }}
              rows={2}
              style={expandedDraft ? { height: 'max(48dvh, min(' + (composerSize.h || 0) + 'px, 60dvh))', maxHeight: '60dvh' } : composerSize.h ? { minHeight: `min(${composerSize.h}px, 60vh)` } : undefined}
              placeholder={tr('输入消息，@ 选择成员，/ 调用技能', 'Message, @ mention, / skills')}
              value={input}
              onFocus={closeAllComposerPopovers}
              onPaste={(e) => {
                const files = e.clipboardData?.files;
                if (files && files.length > 0) {
                  e.preventDefault();
                  void handleAttachFiles(files);
                }
              }}
              onChange={(e) => {
                const nextVal = e.target.value;
                syncTargetsFromInputText(input, nextVal);
                setInput(nextVal);
                detectMentionQuery(nextVal, e.target.selectionStart);
              }}
              onKeyDown={(e) => {
                const action = composerAction(e.nativeEvent, expandedDraft, menuOpen);
                if (action === 'native') return;
                if (action !== 'menu') {
                  e.preventDefault();
                  e.stopPropagation();
                  if (action === 'toggle' || action === 'collapse') toggleDraft();
                  if (action === 'send') void handleSend('chat');
                  return;
                }
                if (slashQuery !== null && slashSkillCandidates.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSlashIndex((i) => (i + 1) % slashSkillCandidates.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSlashIndex((i) => (i - 1 + slashSkillCandidates.length) % slashSkillCandidates.length);
                    return;
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    e.stopPropagation();
                    const picked = slashSkillCandidates[slashIndex] || slashSkillCandidates[0];
                    if (picked?.kind === 'plugin' && e.key === 'Tab') {
                      setSlashQuery(null);
                      return;
                    }
                    if (picked) applySlashCandidate(picked);
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setSlashQuery(null);
                    return;
                  }
                }
                if (mentionQuery !== null && mentionCandidates.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setMentionIndex((i) => (i + 1) % mentionCandidates.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
                    return;
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    e.stopPropagation();
                    insertMentionFromPopup(mentionCandidates[mentionIndex] || mentionCandidates[0]);
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setMentionQuery(null);
                    return;
                  }
                }
              }}
            />
            <button type="button" className="draft-size" aria-expanded={expandedDraft} aria-controls="chat-draft"
              aria-keyshortcuts="Control+Shift+Enter Meta+Shift+Enter"
              title={tr(expandedDraft ? '收起编辑区 (Esc)' : '展开编辑区 (Ctrl+Shift+Enter)', expandedDraft ? 'Collapse (Esc)' : 'Expand (Ctrl+Shift+Enter)')}
              onMouseDown={e => e.preventDefault()} onClick={toggleDraft}>
              {expandedDraft ? <Minimize2 size={15}/> : <Maximize2 size={15}/>}
            </button>
            </div>

            {pendingAttachments.length>0 && (sharedHint||pendingAttachments.some(a=>a.textContent?.length && a.textContent.length>12000)) && <div role="status" className="shared-file-hint">
              {sharedHint}{pendingAttachments.some(a=>(a.textContent?.length||0)>12000)?tr(' · 文本摘录限每个文件前 12000 字',' · First 12,000 characters per text excerpt'):''}
            </div>}
            {targetsDesktop && !desktopWarning && pendingAttachments.length>0 && <div className="desktop-send-check" role="status">
              {desktopNeedsWork && !hasBinary ? tr('豆包对话 · 文本摘录','Doubao Chat · text') : desktopNeedsWork ? tr('豆包桌面附件需要工作模式','Attachments require Work mode')
                : tr('豆包工作模式将读取本次上传的文件副本','Doubao Work will read these local upload copies')}
              {hasBinary && desktopNeedsWork && directDesktop && explicitRecipients[0]===directOnlyId &&
                <button type="button" className="btn btn-sm" onClick={()=>{setDesktopMode('work');localStorage.setItem('doubao.desktop.mode','work')}}>{tr('切换到工作模式','Use Work mode')}</button>}
            </div>}
            {targetsDesktop && !emptyDesktop && (!desktopCheck || desktopWarning) && (
              <div className="desktop-send-check" role="status">
                <span title={desktopWarning || undefined}>{allowHere ? tr('豆包在当前桌面','Doubao is on this desktop')
                  : !desktopCheck ? tr('检查中…','Checking…')
                  : !desktopCheck.error && desktopCheck.editor==='closed' ? tr('豆包未启动，不会自动弹窗','Doubao is closed. No automatic launch.')
                  : !desktopCheck.error && desktopCheck.editor==='minimized' && desktopCheck.desktop==='other'
                    ? tr('发送时会在另一桌面后台还原豆包','Sending restores Doubao on the other desktop')
                  : !desktopCheck.error && desktopCheck.editor==='minimized' ? tr(
                      (desktopCheck.desktopNumber ? '桌面 '+desktopCheck.desktopNumber+' 的' : '')+'豆包已最小化，请先移到另一桌面或手动还原',
                      'Move Doubao to another desktop or restore it manually.')
                  : desktopWarning}</span>
                {desktopWarning && <RecordIssue room={activeRun?.id} reason={desktopWarning} member={desktopRecipient?.name||'豆包'}
                  details={[desktopMode,desktopCheck?.desktop,desktopCheck?.desktopNumber,desktopCheck?.editor,...pendingAttachments.map(a=>a.mimeType)].filter(Boolean).join(' · ')}
                  onToast={flash} onView={()=>setShowTroubleshoot(true)}/>}
                {allowHere && <button type="button" className="btn btn-sm" disabled={!!emptyDesktop || uploadingFiles || sendLaunching}
                  title={tr('只发送这条消息，不更改跨桌面设置','Send this message only, without changing desktop settings')}
                  onClick={()=>void handleSend('chat',undefined,false,false,undefined,false,true)}>
                  {tr('仅本次在此发送','Send once on this desktop')}
                </button>}
                <DesktopRecovery status={desktopCheck} disabled={sendLaunching} onStatus={next=>{
                  acceptDesktopStatus(next);
                  if (!desktopBlock(next,desktopOtherOnly,isEn)) flash(tr('豆包已就绪，请点发送','Doubao ready. Press Send.'));
                }}/>
                {desktopCheck && !allowHere && (desktopCheck.error || desktopCheck.desktop==='unknown' && desktopCheck.editor==='minimized' || !['closed','minimized'].includes(desktopCheck.editor)) && <button type="button" className="btn btn-sm" disabled={sendLaunching}
                  onClick={() => {setDesktopCheck(undefined); void checkDesktop();}}>
                  {tr('重新检查','Recheck')}
                </button>}
              </div>
            )}
            {(expandedDraft || uploadingFiles || sendLaunching || input.length > 0 || pendingAttachments.length > 0) && (
              <div className="composer-feedback">
                <span role="status">
                  {uploadingFiles ? tr('正在上传附件…', 'Uploading…')
                    : sendLaunching ? tr('正在发送…', 'Sending…')
                    : pendingAttachments.length === 1 && isQuote(pendingAttachments[0]) ? tr('已引用消息', 'Message quoted')
                    : pendingAttachments.length > 0 ? tr(`已附加 ${pendingAttachments.length} 个文件`, `${pendingAttachments.length} attached`)
                    : input && draftFailed ? tr('草稿未保存', 'Draft not saved')
                    : input && !menuOpen && !longDraft && !expandedDraft
                      ? tr('草稿 · 当前标签页', 'Draft · This tab')
                      : null}
                </span>
                {!uploadingFiles && !sendLaunching && <>
                  {(longDraft || expandedDraft) && !menuOpen && <span className="draft-count">
                    {expandedDraft && tr('长文编辑 · ', 'Writing · ')}
                    {Array.from(input).length}{tr(' 字符', ' chars')}
                  </span>}
                  <span>{menuOpen
                    ? pluginChoice ? tr('↑↓ 选择 · Enter 运行工具 · Esc 取消', '↑↓ Select · Enter to run · Esc to close')
                      : tr('↑↓ 选择 · Tab / Enter 插入 · Esc 取消', '↑↓ Select · Tab / Enter to insert · Esc to close')
                    : expandedDraft ? tr('Enter 换行 · Ctrl + Enter 发送', 'Enter for newline · Ctrl + Enter to send')
                    : tr('Enter 发送 · Shift + Enter 换行', 'Enter to send · Shift + Enter for a new line')}</span>
                </>}
              </div>
            )}
            <div className="studio-composer-bar chat-controls">
                <button
                  type="button"
                  className={`composer-plus-btn ${attachMenuMode !== 'closed' ? 'active' : ''}`}
                  aria-expanded={attachMenuMode !== 'closed'}
                  disabled={uploadingFiles}
                  onClick={() => toggleComposerPopover('attach')}
                  title={tr('添加附件：上传文件/图片、引用工作区文件或粘贴代码片段', 'Attach files, workspace code, or text snippets')}
                >
                  {uploadingFiles ? <AppleSpinner size={14} /> : <Plus size={15} />}
                </button>
              <button
                type="button"
                className="recipient-trigger"
                aria-expanded={composerPanel === 'members'}
                title={!activeMembers.length ? tr('邀请模型', 'Invite a model') : recipientTitle}
                aria-label={!activeMembers.length ? tr('邀请模型','Invite') : tr(`接收人：${recipientTitle}`, `Recipients: ${recipientTitle}`)}
                onClick={() => activeMembers.length ? toggleComposerPopover('members') : setShowInvite(true)}
              >
                <AtSign size={15} />
                {recipients.length > 0 && <small>{defaultRecipient ? tr('默认发给', 'Default') : tr('发给', 'To')}</small>}
                {recipients.length > 1 && <b className="recipient-count">{recipients.length}</b>}
                <span aria-live="polite">{activeMembers.length ? recipientLabel : tr('邀请模型', 'Invite')}</span>
                <ChevronDown size={12} />
              </button>
              {composerPanel === 'members' && (
                <div className="chat-picker" role="group" aria-label={tr('选择接收人', 'Choose recipients')}>
                  <div className="chat-picker-heading">
                    {explicitRecipients.length
                      ? tr(`已选 ${explicitRecipients.length} / ${activeMembers.length} 位成员`, `${explicitRecipients.length} of ${activeMembers.length} selected`)
                      : tr('选择接收人 · 可多选', 'Choose recipients')}
                    <button type="button" onClick={() => { setComposerPanel(null); textareaRef.current?.focus(); }}>
                      {tr('完成', 'Done')}
                    </button>
                  </div>
                  {activeMembers.length > 1 && (
                    <button type="button" onClick={toggleAllTargets} aria-pressed={allTargetsSelected}>
                      <AtSign size={16} />{hasDirectOnly ? tr('全员（不含需单独 @ 的成员）','Everyone except desktop clients') : tr('全员', 'Everyone')}
                      {allTargetsSelected && <Check size={15} />}
                    </button>
                  )}
                  {activeMembers.map(m => (
                    <button key={m.id} type="button" onClick={() => handlePillClick(m.id, m.name)}
                      aria-pressed={explicitRecipients.includes(m.id)}>
                      <MemberAvatar name={m.name} avatar={m.avatar} color={m.color} size={20} radius={6} />
                      <span>{labelFor(m.id,m.name)}</span>
                      <small>{isClientMember(m.id)?m.subtitle:isDesktopMember(m.id) ? (m.presence==='working' ? tr('工作中','Working') : desktopBadge(desktopCheck,desktopOtherOnly,isEn).label) : m.presence === 'working' ? tr('工作中', 'Working') : m.needsWake ? tr('需唤醒', 'Wake') : unverifiedWorkBuddy.has(m.id)?tr('待验证','Unverified'):tr('就绪', 'Ready')}</small>
                      {recipients.includes(m.id) && (defaultRecipient
                        ? <small>{tr('默认', 'Default')}</small> : <Check size={15} />)}
                    </button>
                  ))}
                </div>
              )}
              <div className="studio-send-group">
                {editMode && !isSimpleMode && (
                  <button type="button" className="workflow-pill-btn edit-mode-pill active is-enabled"
                    onClick={() => setEditMode(false)} title={tr('点击关闭改文件模式', 'Disable file edits')}>
                    <FilePen size={13} />{tr('改文件 开', 'Edit On')}
                  </button>
                )}
                {!editMode && activeMembers.length>=2 && (
                  <button type="button" className="chat-settings-trigger" aria-expanded={showRelayMenu}
                    aria-label={tr('发言方式','Speaking order')+' · '+conversationChoice.label}
                    title={conversationChoice.hint} onClick={()=>toggleComposerPopover('relay')}>
                    <Repeat size={15}/>{conversationMode==='auto' ? tr('自动互聊','Auto') : conversationChoice.label}
                  </button>
                )}
                <button type="button" className="chat-settings-trigger"
                  aria-label={tr('更多对话选项与工作流', 'More chat options and workflows')} aria-expanded={composerPanel === 'options'}
                  title={tr('更多对话选项与工作流', 'More chat options and workflows')} onClick={() => toggleComposerPopover('options')}>
                  <Settings2 size={16} />
                  <span>{tr('更多', 'More')}</span>
                </button>
                {composerPanel === 'options' && (
                  <div className="chat-picker chat-options" role="group" aria-label={tr('对话设置', 'Chat settings')}>
                    {!isRunning && (
                      <button
                        type="button"
                        className={`workflow-pill-btn ${showComposerWfMenu ? 'active' : ''} ${showCanvas ? 'is-enabled' : ''}`}
                        onClick={() => toggleComposerPopover('workflow')}
                        title={tr(
                          `工作流快捷菜单（当前：${workflow?.name || '默认工作流'}）— 切换已有工作流、直接运行、自动配模型或打开画布`,
                          `Workflow Quick Menu (Active: ${workflow?.name || 'Default'}) — switch workflows, run, auto-assign models, or open canvas`,
                        )}
                      >
                        <GitBranch size={13} />
                        <span>{isSimpleMode ? tr('步骤流', 'Steps') : tr('工作流', 'Workflow')}</span>
                        <ChevronDown size={11} className={`cwf-chevron ${showComposerWfMenu ? 'is-open' : ''}`} />
                      </button>
                    )}
                    {!isSimpleMode && (
                      <button
                        type="button"
                        className={`workflow-pill-btn ${showQuickExtMenu ? 'active' : ''}`}
                        onClick={() => toggleComposerPopover('ext')}
                        title={tr(
                          '随手调用技能、运行插件或开关全局资料注入（也可在输入框打 / 唤起）',
                          'Run skills, plugins, or toggle global context (or type /)',
                        )}
                      >
                        <Blocks size={13} />
                        <span>{tr('扩展', 'Tools')}</span>
                      </button>
                    )}
                    {!isSimpleMode && activeMembers.length > 0 && (
                      <button
                        type="button"
                        className={`workflow-pill-btn ${showThinkingMenu ? 'active' : ''}`}
                        onClick={() => toggleComposerPopover('thinking')}
                        title={tr('快捷调节各个模型的思考深度', 'Adjust reasoning effort per model')}
                      >
                        <Brain size={13} />
                        <span>{tr('思考', 'Think')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={`workflow-pill-btn relay-pill-btn ${showRelayMenu ? 'active' : ''} ${autoRelayRounds === -1 ? 'is-infinite' : autoRelayRounds > 0 ? 'is-enabled' : ''}`}
                      onClick={() => toggleComposerPopover('relay')}
                      title={tr(
                        '设置 AI 之间 @点名 自动互聊接力轮数（支持关闭 / 自定义 / ∞ 无限）',
                        'Configure AI-to-AI @mention auto-relay rounds (Off / Custom / ∞)',
                      )}
                    >
                      <Repeat size={13} />
                      <span>
                        {autoRelayRounds === -1
                          ? tr('互聊 ∞', 'Relay ∞')
                          : autoRelayRounds > 0
                            ? isEn
                              ? `Relay ${autoRelayRounds}`
                              : `互聊 ${autoRelayRounds}轮`
                            : tr('互聊 关', 'Relay Off')}
                      </span>
                    </button>
                    {!isSimpleMode && (
                      <button
                        type="button"
                        className={`workflow-pill-btn edit-mode-pill ${editMode ? 'active is-enabled' : ''}`}
                        aria-pressed={editMode}
                        onClick={() => {
                          const next = !editMode;
                          setEditMode(next);
                          setComposerPanel(null);
                          flash(
                            next
                              ? tr('已开启改文件模式（成员可编辑工作区文件）', 'Edit mode on (members may edit workspace files)')
                              : tr('已关闭改文件模式（只读讨论）', 'Edit mode off (read-only discussion)'),
                          );
                        }}
                        title={tr(
                          '改文件模式：开启后，被点名的成员可以改工作区里的文件。订阅命令行成员在各自的独立 git 分支里改，回复下面会出现改动，由你决定合并还是丢弃；外部 agent 会直接改工作区，回复下面会列出它改了哪些文件。关闭时，成员会被要求不要改文件。',
                          'Edit mode: when on, mentioned members may change files. Subscription CLI members work on their own git branch per reply and you merge or discard below the reply; external agents write the workspace directly and the files they touched are listed. When off, members are asked not to change files.',
                        )}
                      >
                        <FilePen size={13} />
                        <span>{editMode ? tr('改文件 开', 'Edit On') : tr('改文件 关', 'Edit Off')}</span>
                      </button>
                    )}
                  </div>
                )}
                {isRunning && (
                  <button
                    type="button"
                    className="send-circle stop"
                    title={tr('停止所有进行中的回复 / 立刻中断互聊接力', 'Stop all active replies / abort relay')}
                    onClick={handleAbort}
                  >
                    <Square size={12} fill="currentColor" />
                  </button>
                )}
                {isRunning && recipients.length > 0 && (input.trim() || pendingAttachments.length > 0) && (
                  <button
                    type="button"
                    className="workflow-pill-btn interrupt-send-btn"
                    disabled={uploadingFiles || sendLaunching}
                    title={tr(
                      '停掉正在进行的回复和互聊接力，再按这条新指令继续（换方向、纠正跑偏时用）',
                      'Stop the replies and relay still running, then continue with this new instruction',
                    )}
                    onClick={() => {
                      void handleSend('chat', undefined, false, false, undefined, true);
                    }}
                  >
                    <Zap size={13} />
                    <span>{tr('打断并改方向', 'Interrupt & redirect')}</span>
                  </button>
                )}
                <ComposerEnhance key={draftKey} value={input}
                  disabled={sendLaunching || composerVoice.isListening || composerVoice.isTranscribing}
                  onOpen={closeAllComposerPopovers} onChange={next => {
                    setInput(next);
                    requestAnimationFrame(() => {
                      const field = textareaRef.current;
                      if (field?.value === next) {
                        field.focus();
                        field.setSelectionRange(next.length, next.length);
                      }
                    });
                  }} />
                <button
                  type="button"
                  className={`composer-mic-btn ${composerVoice.isListening ? 'is-listening' : ''} ${composerVoice.isTranscribing ? 'is-busy' : ''}`}
                  title={
                    composerVoice.isListening
                      ? tr('正在语音录入，点击结束识别', 'Listening… click to stop')
                      : tr('语音输入（支持 Windows 本地离线识别，桌面端按 Alt+Space 唤起 Skydive 悬浮语音条）', 'Voice input (offline Windows STT / Alt+Space floating bar)')
                  }
                  disabled={composerVoice.isTranscribing}
                  onClick={composerVoice.toggle}
                >
                  {composerVoice.isTranscribing ? (
                    <Loader2 size={14} className="spin" />
                  ) : composerVoice.isListening ? (
                    <MicOff size={14} />
                  ) : (
                    <Mic size={14} />
                  )}
                </button>
                <button
                  type="button"
                  className={`send-circle ${sendLaunching ? 'is-launching' : ''}`}
                  aria-busy={sendLaunching}
                  aria-label={sendLaunching ? tr('发送中','Sending') : !recipients.length ? (activeMembers.length ? tr('选择接收人','Choose recipients') : tr('邀请模型','Invite a model')) : (isRunning ? tr('补充给 ','Add message to ') : tr('发送给 ','Send to ')) + recipientTitle}
                  disabled={uploadingFiles || sendLaunching || !!emptyDesktop || (!input.trim() && pendingAttachments.length === 0)}
                  title={
                    !recipients.length ? (activeMembers.length ? tr('先选择接收人','Choose recipients first') : tr('先邀请模型','Invite a model first')) : isRunning
                      ? tr('补充一条消息，不打断正在进行的回复', 'Add a message without stopping the running replies') + (expandedDraft ? ' (Ctrl+Enter)' : ' (Enter)')
                      : tr(`发送给 ${recipientTitle}`, `Send to ${recipientTitle}`) + (expandedDraft ? ' (Ctrl+Enter)' : ' (Enter)')
                  }
                  onClick={() => {
                    textareaRef.current?.focus();
                    void handleSend('chat');
                  }}
                >
                  {sendLaunching ? <AppleSpinner size={16} /> : !recipients.length && (input.trim() || pendingAttachments.length) ? <AtSign size={17} /> : <ArrowUp size={17} />}
                </button>
              </div>
            </div>
          </div>
        </footer>
      </div>

      {showProjectWorkspace && (
        <>
          {!canvasFullscreen && (
            <div
              className={`canvas-split-resizer ${isResizingCanvas ? 'is-dragging' : ''}`}
              onMouseDown={handleStartCanvasResize}
              title="左右拖动调整聊天与工作区分屏宽度"
            />
          )}
          <div
            className={`canvas-pane-shell ${canvasFullscreen ? 'is-fullscreen' : ''}`}
            style={canvasFullscreen ? undefined : { width: canvasWidthPx }}
          >
            <WorkspacePane
              repoPath={repoPath}
              isFullscreen={canvasFullscreen}
              onToggleFullscreen={() => setCanvasFullscreen((v) => !v)}
              onClose={closeRightSplitPane}
              onChangeRepoPath={(nextPath) => {
                void persistRepoPath(nextPath);
                flash(`已切换并保存工作区：${nextPath}`);
              }}
              onPickFolderDesktop={handlePickFolder}
              onAttachFileToChat={handleAttachWorkspaceFile}
              onInsertPromptToChat={(text) => {
                setInput((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${text}` : text));
                focusTextareaAtEnd();
              }}
              onToast={flash}
            />
          </div>
        </>
      )}

      {showSharedBrowser && <SharedBrowserPanel onClose={() => setShowSharedBrowser(false)} />}

      {showDesktopPilot && (
        <SkydiveVoiceBar inline onCloseInline={() => setShowDesktopPilot(false)} />
      )}

      {showCanvas && workflow && (
        <>
          {!canvasFullscreen && (
            <div
              className={`canvas-split-resizer ${isResizingCanvas ? 'is-dragging' : ''}`}
              onMouseDown={handleStartCanvasResize}
              title="左右拖动调整聊天与画布分屏宽度"
            />
          )}
          <div
            className={`canvas-pane-shell ${canvasFullscreen ? 'is-fullscreen' : ''}`}
            style={canvasFullscreen ? undefined : { width: canvasWidthPx }}
          >
            <WorkflowTemplateCanvas
              appMode={appMode}
              onSwitchToProMode={() => handleSwitchAppMode('pro')}
              workflow={workflow}
              workflowTemplates={workflowTemplates}
              providers={combinedProviders}
              run={activeRun}
              theme={theme}
              isFullscreen={canvasFullscreen}
              onToggleFullscreen={() => setCanvasFullscreen((v) => !v)}
              onClose={() => {
                closeWorkflowPreflight();
                closeRightSplitPane();
              }}
              canUndo={history.past.length > 0}
              canRedo={history.future.length > 0}
              onHistory={onCanvasHistory}
              onSaveWorkflow={handleSaveWorkflow}
              onSaveNode={async node => {
                return !!(await saveWorkflowNode(node));
              }}
              onApplyTemplate={handleApplyWorkflowTemplate}
              onSaveAsTemplate={handleSaveAsWorkflowTemplate}
              onCreateBlankCanvas={handleCreateBlankCanvas}
              onImportWorkflow={handleImportWorkflow}
              preflight={workflowPreflight?.report ?? null}
              showPreflight={workflowPreflight !== null}
              preflightBusy={preflightBusy}
              preflightError={workflowPreflight?.error ?? ''}
              runPending={runPendingOnCanvas}
              onPreflight={(live) =>
                void runWorkflowPreflight(live).then((rep) => announcePreflightResult(rep, false))
              }
              onClosePreflight={closeWorkflowPreflight}
              onContinueWorkflow={continueWorkflowRun}
              onSetFallback={(id, memberId) => void handleSetWorkflowFallback(id, memberId)}
              onReplaceNodeMember={(id, memberId) => void handleReplaceWorkflowMember(id, memberId)}
              defaultRepoPath={defaultRepoPath}
              onChangeRepoPath={(nextPath) => void handleFixWorkflowRepoPath(nextPath)}
              onPickFolder={handlePickFolderForPreflight}
              onOpenProviders={() => setShowProviders(true)}
              onToast={flash}
              onDeleteTemplate={handleDeleteWorkflowTemplate}
              onAutoAssignModels={handleAutoAssignWorkflowModels}
              onGenerateWorkflow={handleGenerateWorkflowFromPrompt}
              onCancelGenerateWorkflow={handleCancelWorkflowGenerate}
              aiGeneratorOptions={wfAiGeneratorOptions}
              aiGeneratorId={wfAiGeneratorId}
              onChangeAiGeneratorId={handleChangeWfAiGeneratorId}
              onRunWorkflow={(promptText, dryRun) => void handleRunWorkflow(promptText, dryRun)}
              onAbortWorkflow={handleAbort}
              onRerunFromNode={handleRerunFromNode}
              onOpenApproval={() => setReviewKey(approvalKey)}
              onExportMarkdown={handleExportMarkdown}
              onArchiveOutputToKnowledge={handleArchiveTextToKnowledge}
              hasComposerInput={Boolean(input.trim() || pendingAttachments.length > 0)}
              composerInput={input}
              onChangeComposerInput={setInput}
              onFocusComposer={() => {
                if (!canvasFullscreen) focusMainComposer();
                if (!input.trim() && pendingAttachments.length === 0) {
                  flash(
                    canvasFullscreen
                      ? tr('请先在底部输入框填写任务需求或添加附件，再点击「开始运行」', 'Enter your task or attach files below before clicking Run')
                      : tr('请先在左侧统一输入框填写任务需求或添加附件，再点击「开始运行」', 'Enter your task or attach files in the composer on the left before clicking Run'),
                  );
                }
              }}
              pendingAttachments={pendingAttachments}
              uploadingFiles={uploadingFiles}
              onAttachFiles={handleAttachFiles}
              onRemoveAttachment={(attId) =>
                setPendingAttachments((prev) => prev.filter((x) => x.id !== attId))
              }
            />
          </div>
        </>
      )}

      {showWorkspace && workflow && (
        <TaskWorkspaceDrawer
          workflow={workflow}
          workflowTemplates={workflowTemplates}
          providers={combinedProviders}
          run={activeRun}
          progressTarget={progressTarget?.runId === activeRun?.id ? progressTarget : null}
          activeTab={workspaceTab}
          onChangeTab={setWorkspaceTab}
          onClose={() => { setProgressTarget(null); setShowWorkspace(false); }}
          onSaveNode={handleSaveNode}
          onSaveWorkflow={handleSaveWorkflow}
          onApplyTemplate={handleApplyWorkflowTemplate}
          onSaveAsTemplate={handleSaveAsWorkflowTemplate}
          onDeleteTemplate={handleDeleteWorkflowTemplate}
          onRerunFromNode={handleRerunFromNode}
          onOpenApproval={() => setReviewKey(approvalKey)}
          onAddMaterial={handleAddMaterial}
          onDeleteMaterial={handleDeleteMaterial}
          onExportMarkdown={handleExportMarkdown}
        />
      )}

      {toast && (
        <div key={toast} className="toast" role="status" aria-live="polite">
          <span className="ap-toast-dot" aria-hidden="true" />
          <span>{toast}</span>
        </div>
      )}

      {guideTab && <GuideModal initialTab={guideTab} onClose={() => setGuideTab(null)} />}

      {paidGuard && (
        <div className="modal-backdrop" onClick={() => setPaidGuard(null)}>
          <div
            className="modal paid-guard-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="paid-guard-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 id="paid-guard-title">
                {paidGuard.mode === 'workflow'
                  ? tr('真实运行这条工作流？', 'Run this workflow for real?')
                  : paidGuard.firstInRoom
                    ? tr('这个会话第一次真实调用模型', 'First paid call in this room')
                    : tr('互聊轮数调高了', 'Auto-relay limit raised')}
              </h2>
            </div>
            <div className="modal-body">
              <p>{tr('这次会调用：', 'This will call:')}</p>
              <ul className="paid-guard-list">
                {paidGuard.members.map((m) => (
                  <li key={m.id}>
                    <strong>{labelFor(m.id,m.name)}</strong>
                    <span className={`paid-guard-tag is-${m.billing}`}>
                      {m.billing === 'api'
                        ? tr('API 按量计费', 'API, billed per token')
                        : tr('消耗订阅额度', 'uses subscription quota')}
                    </span>
                  </li>
                ))}
              </ul>
              {paidGuard.mode === 'workflow' ? (
                <p className="paid-guard-note">
                  {tr(
                    `工作流共 ${paidGuard.workflowSteps} 个板块，会依次调用上面的模型。想先看流程，可以在画布里用试跑。`,
                    `The workflow has ${paidGuard.workflowSteps} steps and calls the models above in turn. Use a dry run on the canvas to preview it first.`,
                  )}
                </p>
              ) : paidGuard.relayRounds === -1 ? (
                <p className="paid-guard-note is-warn">
                  {tr(
                    '互聊设为不限轮数：模型之间会一直互相 @ 接力，直到你点停止。',
                    'Auto-relay is unlimited: models keep @-mentioning each other until you press Stop.',
                  )}
                </p>
              ) : paidGuard.relayRounds > 0 ? (
                <p className="paid-guard-note">
                  {tr(
                    `互聊最多 ${paidGuard.relayRounds} 轮：被 @ 到的其他成员也会被调用。`,
                    `Auto-relay up to ${paidGuard.relayRounds} rounds: other members who get @-mentioned are called too.`,
                  )}
                </p>
              ) : null}
              <p className="paid-guard-foot">
                {tr(
                  '确认后，这个会话在同样或更低的设置下不再提示。',
                  'After you confirm, this room will not ask again at the same or a lower setting.',
                )}{' '}
                <button type="button" className="guide-inline-link" onClick={() => setGuideTab('rules')}>
                  {tr('各平台使用规则', 'Platform rules')}
                </button>
              </p>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setPaidGuard(null);
                }}
              >
                {tr('先不发', 'Cancel')}
              </button>
              <button
                type="button"
                className="btn btn-ink btn-sm"
                autoFocus
                onClick={() => {
                  const g = paidGuard;
                  setPaidGuard(null);
                  void handleSend(g.mode, g.overrideContent, g.dryRun, true, g.workflowRequest, g.interrupt);
                }}
              >
                {paidGuard.mode === 'workflow' ? tr('确认运行', 'Run') : tr('确认发送', 'Send')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showInvite && (
        <InviteAgentModal onCloud={()=>{setShowInvite(false);setShowCloud(true)}}
          inventory={inventory} discovering={discovering}
          sources={[
            ...CLI_MODEL_SOURCES.filter(source=>localClis[source.id]),
            ...configuredModelPickerSources(providers).filter(source=>configuredProviders.some(p=>source.id==='api:'+p.id || source.id==='cli:'+p.id)),
          ]}
          providers={readyProviders}
          webStates={webFeedback.states}
          onPick={source=>{ setShowInvite(false); setModelPickerSource(source); }}
          onMention={(id,name)=>{ setShowInvite(false); mentionMemberQuick(id,name); }}
          roomId={activeRun?.id || ''}
          agents={connectedAgents}
          onClose={() => setShowInvite(false)}
          onOpenProviders={() => {
            setShowInvite(false);
            setShowProviders(true);
          }}
          onJoined={agent => {
            setMemberFilter(null);
            if (!sidebarSections.members) toggleSidebarSection('members');
            setConnectedAgents(prev => [agent, ...prev.filter(a => a.id !== agent.id)]);
            setShowInvite(false);
            flash(agent.name+tr(' 已加入',' joined'));
          }}
          onRenameAgent={handleRenameAgent}
          onDeleteAgent={handleDeleteAgent}
        />
      )}

      {rinneOpen && (
        <RinneAssistant
          view={rinneView}
          onView={setRinneView}
          providers={providers}
          briefing={rinneBriefing}
          onDismissBriefing={() => setRinneBriefing([])}
          activeRoomId={activeRun?.id}
          onOpenRoom={(roomId) => {
            const show = (r: WorkflowRun) => {
              switchRoom(r);
            };
            const known = runs.find((x) => x.id === roomId);
            if (known) return show(known);
            // a room she just made: fetch it and add it to the list
            void api
              .getRun(roomId)
              .then(({ run }) => {
                setRuns((prev) => (prev.some((x) => x.id === run.id) ? prev : [run, ...prev]));
                show(run);
              })
              .catch(() => undefined);
          }}
          busy={rinneBusy}
          onBusy={setRinneBusy}
          onTyping={setRinneTyping}
          onClose={() => {
            setRinneOpen(false);
            setRinneTyping(false);
          }}
          onToast={flash}
        />
      )}
      {showTroubleshoot && (
        <TroubleshootModal
          agents={connectedAgents}
          run={activeRun}
          onClose={() => setShowTroubleshoot(false)}
          onOpenProviders={() => setShowProviders(true)}
          onStopStandby={async (agentId, name) => {
            await api.stopAgentStandby(agentId);
            flash(`已通知「${name}」退出待命监听`);
          }}
          onDetectCli={async (agentId) => {
            const res = await api.detectAgentCli(agentId);
            flash(res.message);
          }}
          onToast={flash}
        />
      )}

      {showProviders && (
        <ProvidersModal
          onHealth={(rows,clis)=>{ setLocalClis(clis); setProviderHealth(Object.fromEntries(rows.map(h=>[h.id,h]))); }}
          providers={providers}
          onClose={() => setShowProviders(false)}
          onOpenInvite={() => {
            setShowProviders(false);
            setShowInvite(true);
          }}
          onOpenModels={(source) => {
            setShowProviders(false);
            setModelPickerSource(source);
          }}
          onOpenRules={() => setGuideTab('rules')}
          onSaved={(updated) => {
            setProviders(updated);
            void refreshProviderHealth();
            flash('已保存模型池');
          }}
        />
      )}

      {modelPickerSource && (
        <ModelPickerModal
          key={modelPickerSource.id}
          source={modelPickerSource}
          onClose={() => setModelPickerSource(null)}
          onJoined={(updated, memberIds) => {
            setProviders(updated);
            setModelPickerSource(null);
            void refreshProviderHealth();
            setMemberFilter(null);
            if (!sidebarSections.members) toggleSidebarSection('members');
            flash(tr(`已将 ${memberIds.length} 个 ${modelPickerSource.label} 模型加入群聊`, `Added ${memberIds.length} ${modelPickerSource.label} models`));
          }}
        />
      )}

      {reviewKey === approvalKey && isWaitingApproval && activeRun && runWorkflow && (
        <ApprovalModal
          run={activeRun}
          workflow={runWorkflow}
          providers={combinedProviders}
          feedback={inlineFeedback}
          onFeedback={setInlineFeedback}
          submitting={approvalBusy}
          gateTitle={waitingGates.find(g => g.id === approvalGateId)?.title}
          onClose={() => setReviewKey(null)}
          onSubmit={handleApproval}
        />
      )}

      {editingMember && (() => {
        const matchedProv =
          editingMember.kind === 'provider'
            ? providers.find((p) => p.id === editingMember.id)
            : undefined;
        const matchedAgent =
          editingMember.kind === 'agent'
            ? connectedAgents.find((a) => a.id === editingMember.id)
            : undefined;
        const isClaudeCli = Boolean(matchedProv?.command?.toLowerCase().includes('claude'));
        const isDirectApi = Boolean(matchedProv?.apiKey?.trim());
        const isCreditsClient =
          Boolean(matchedAgent?.relayName?.toLowerCase().includes('workbuddy')) ||

          editingMember.name.toLowerCase().includes('workbuddy');
        const webMember=/^(doubao|deepseek)-web-/.test(editingMember.id);
        const desktopMember=directDesktopOnly(editingMember.id);
        const channelTag = webMember ? tr('网页版','Web') : desktopMember ? tr('桌面版','Desktop') : isDirectApi
          ? '直连 API · 官方精确计数'
          : isClaudeCli
            ? 'Claude 订阅制 · 官方 JSON 精确计数'
            : isCreditsClient
              ? 'WorkBuddy 积分制'
              : matchedAgent?.lastBridgeAt
                ? 'AWS Quick 订阅制 · 文件桥接'
                : editingMember.kind === 'agent'
                  ? '订阅制桌面端'
                  : '本地订阅 CLI';
        const defaultQuotaMode = isDirectApi
          ? 'tokens'
          : isCreditsClient
            ? 'credits'
            : 'subscription';
        const memberWithMeta: EditableMember = {
          ...editingMember,
          memberSource: memberSources.get(editingMember.id),
          statusLabel: editingMember.kind==='provider' ? failures.get(editingMember.id) : isClientMember(editingMember.id)?editingMember.subtitle:desktopMember ? desktopBadge(desktopCheck,desktopOtherOnly,isEn).label : webFeedback.states[editingMember.id]?.label,
          needsWake: sidebarMembers.find(m => m.id === editingMember.id)?.needsWake,
          hasApiKey: isDirectApi,
          channelTag,
          defaultQuotaMode,
        };
        return (
          <MemberProfileModal
            member={memberWithMeta}
            usage={memberUsage[editingMember.id]}
            onClose={() => setEditingMember(null)}
            onSave={(payload) => handleSaveMemberProfile(editingMember, payload)}
            onToggleOnline={(nextOnline) =>
              handleToggleMemberOnline(editingMember, nextOnline)
            }

            onSaveQuota={async (quotaPatch: Partial<MemberQuotaConfig>) => {
              const { usage } = await api.updateMemberQuota(editingMember.id, quotaPatch);
              setMemberUsage(usage);
            }}
            onResetUsage={async () => {
              const { usage } = await api.resetMemberUsage(editingMember.id);
              setMemberUsage(usage);
            }}
            onRefreshBalance={async () => {
              const res = await api.refreshMemberBalance(editingMember.id);
              if (res.usage) setMemberUsage(res.usage);
              return res;
            }}
          />
        );
      })()}

      {workbenchTab && (
        <WorkbenchModal
          workbench={workbench}
          initialTab={workbenchTab}
          repoPath={repoPath}
          activeRoomId={activeRun?.id || ''}
          members={sidebarMembers.map((m) => ({ id: m.id, name: m.name, color: m.color }))}
          onClose={() => setWorkbenchTab(null)}
          onSaveWorkbench={handleSaveWorkbench}
          onTestPlugin={handleTestPlugin}
          onRunSchedule={handleRunSchedule}
          onInsertPrompt={(text, mode, sendImmediately) => {
            if (sendImmediately) {
              if (mode === 'workflow') void handleRunWorkflow(text);
              else void handleSend('chat', text);
            } else {
              setInput(text);
              requestAnimationFrame(() => textareaRef.current?.focus());
            }
          }}
        />
      )}
      {memberContextMenu && (
        <div
          className="member-context-menu" key={memberContextMenu.member.id+(memberContextMenu.page||'home')}
          role="menu"
          style={{ left: memberContextMenu.x, top: memberContextMenu.page ? Math.max(8,Math.min(memberContextMenu.y,window.innerHeight-(memberContextMenu.page==='settings'?550:240))) : memberContextMenu.y, maxHeight: memberContextMenu.page ? (memberContextMenu.page==='settings'?Math.min(542,window.innerHeight-16):Math.min(232,window.innerHeight-16)) : window.innerHeight-memberContextMenu.y-8, overflowY: 'auto' }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mcm-head">
            <span
              className="wb-scope-dot"
              style={{ background: memberContextMenu.member.color }}
            />
            <span className="mcm-title">{labelFor(memberContextMenu.member.id,memberContextMenu.member.name)}</span>
          </div>

          {memberContextMenu.page && <button type="button" role="menuitem" className="mcm-item mcm-back" autoFocus
            onClick={()=>setMemberContextMenu({...memberContextMenu,page:undefined,confirmDelete:false})}>
            <ChevronLeft size={15}/>{tr('返回','Back')}
          </button>}
          {!memberContextMenu.page && <>
          {activeMemberIds.includes(memberContextMenu.member.id) && <button
            type="button"
            className="mcm-item"
            role="menuitem"
            onClick={() => {
              const target = memberContextMenu.member;
              setMemberContextMenu(null);
              if (target.presence === 'offline') {
                flash(`「${target.name}」当前离线，请先恢复在线`);
                return;
              }
              mentionMemberQuick(target.id, target.name);
            }}
          >
            <AtSign size={13} />
            <span>{tr('点名发言', '@ Mention in Chat')}</span>
          </button>}

          <button type="button" className="mcm-item" role="menuitem"
            aria-expanded={expandedMemberId === memberContextMenu.member.id}
            onClick={() => {
              const id = memberContextMenu.member.id;
              setMemberContextMenu(null);
              setExpandedMemberId(prev => prev === id ? null : id);
            }}>
            <ChevronDown size={13} />
            <span>{expandedMemberId === memberContextMenu.member.id
              ? tr('收起成员预览', 'Hide member preview') : tr('用量与发言', 'Usage and messages')}</span>
          </button>


          {isDesktopMember(memberContextMenu.member.id) && <button type="button" role="menuitem" className="mcm-item"
            disabled={viewingDesktop} onClick={()=>void viewDoubao()}><Monitor size={14}/>{viewLabel}</button>}
          {memberContextMenu.site && (
            <button type="button" role="menuitem" className="mcm-item"
              title={webFeedback.states[memberContextMenu.member.id]?.detail}
              onClick={async () => {
                const { member, site } = memberContextMenu;
                if (!site) return;
                setMemberContextMenu(null);
                const room = connectedAgents.find(a => a.id === member.id)?.roomId || activeRun?.id;
                if (!room) { flash(tr('请先选择会话', 'Select a session first')); return; }
                await webFeedback.open({id:member.id,site,room});
              }}>
              <Globe size={13} />
              <span>{memberContextMenu.site === 'doubao'
                ? tr('打开豆包网页版', 'Open Doubao Web')
                : tr('打开 DeepSeek 网页版', 'Open DeepSeek Web')}</span>
            </button>
          )}

          <div className="mcm-sep"/>
          {!menuAgent?.relayParent && (memberContextMenu.site || desktopMenuOpen) &&
            <button type="button" role="menuitem" className="mcm-item" onClick={()=>setMemberContextMenu({...memberContextMenu,page:'settings'})}>
              <Settings2 size={14}/>{tr('模型与连接','Model and connection')}<ChevronRight size={13} style={{marginLeft:'auto'}}/>
            </button>}
          {!menuAgent?.relayParent && <button
            type="button"
            className="mcm-item"
            role="menuitem"
            onClick={() => {
              const target = memberContextMenu.member;
              setMemberContextMenu(null);
              setEditingMember({
                id: target.id,
                name: target.name,
                kind: target.kind,
                presence: target.presence,
                subtitle: target.subtitle,
                avatar: target.avatar,
                color: target.color,
              });
            }}
          >
            <Pencil size={13} />
            <span>{tr('成员详情', 'Member details')}</span>
          </button>}

          <button type="button" role="menuitem" className="mcm-item" onClick={()=>setMemberContextMenu({...memberContextMenu,page:'manage'})}>
            <MoreHorizontal size={14}/>{tr('成员管理','Manage member')}<ChevronRight size={13} style={{marginLeft:'auto'}}/>
          </button>
          </>}
          {memberContextMenu.page==='settings' && <>
          {memberContextMenu.member.id==='doubao-desktop-local' && (
            <DoubaoDesktopSettings profiles={menuAgent?.relayProfiles} status={desktopCheck} onStatus={acceptDesktopStatus} mode={desktopMode} otherOnly={desktopOtherOnly}
              model={desktopModels[desktopMode==='work'?'work':'chat']}
              onModel={value=>{
                const mode=desktopMode==='work'?'work':'chat';
                setDesktopModels(prev=>({...prev,[mode]:value}));
                localStorage.setItem('doubao.desktop.model.'+mode,value);
              }}
              onMode={mode=>{setDesktopMode(mode);localStorage.setItem('doubao.desktop.mode',mode);}}
              onOtherOnly={enabled=>{setDesktopOtherOnly(enabled);localStorage.setItem('doubao.desktop.otherOnly',String(enabled));}}/>
          )}
          {!menuAgent?.relayParent && memberContextMenu.site && (
            <WebMemberSettings profiles={menuAgent?.relayProfiles} key={memberContextMenu.member.id} site={memberContextMenu.site}
              room={connectedAgents.find(a=>a.id===memberContextMenu.member.id)?.roomId || activeRun?.id || ''}
              thinking={connectedAgents.find(a=>a.id===memberContextMenu.member.id)?.thinkingLevel}
              onThinking={level=>handleSetThinkingLevel(memberContextMenu.member,level)}
              flash={flash} />
          )}

          {!menuAgent?.relayParent && (memberContextMenu.site || memberContextMenu.member.id===directOnlyId) &&
            <RelayTest key={memberContextMenu.member.id} site={memberContextMenu.site || 'desktop'} room={activeRun?.id||''}
              mode={desktopMode==='work'?'work':'chat'} model={desktopModels[desktopMode==='work'?'work':'chat']} otherOnly={desktopOtherOnly}/>}
          </>}
          {memberContextMenu.page==='manage' && <>
          {!menuAgent?.relayParent && <>
          {!memberContextMenu.site && <button
            type="button"
            className="mcm-item"
            role="menuitem"
            onClick={() => {
              const target = memberContextMenu.member;
              const nextOnline = target.presence === 'offline';
              setMemberContextMenu(null);
              void handleToggleMemberOnline(
                {
                  id: target.id,
                  name: target.name,
                  kind: target.kind,
                },
                nextOnline,
              );
            }}
          >
            <Power size={13} />
            <span>
              {memberContextMenu.member.presence === 'offline'
                ? tr('恢复在线', 'Set Online')
                : tr('设为离线', 'Set Offline')}
            </span>
          </button>}

          {memberContextMenu.member.listening && (
            <button
              type="button"
              className="mcm-item"
              role="menuitem"
              onClick={() => {
                const target = memberContextMenu.member;
                setMemberContextMenu(null);
                void api.stopAgentStandby(target.id).then(() => {
                  flash(
                    isEn
                      ? `Notified "${target.name}" to exit standby`
                      : `已通知「${target.name}」退出待命监听`,
                  );
                });
              }}
            >
              <Square size={12} />
              <span>{tr('停止待命监听', 'Stop Standby Listener')}</span>
            </button>
          )}

          </>}
          <div className="mcm-sep" />

          <button
            type="button"
            className={`mcm-item danger ${memberContextMenu.confirmDelete ? 'confirm' : ''}`}
            role="menuitem"
            onClick={async () => {
              if (!memberContextMenu.confirmDelete) {
                setMemberContextMenu((prev) =>
                  prev ? { ...prev, confirmDelete: true } : null,
                );
                return;
              }
              const target = memberContextMenu.member;
              setMemberContextMenu(null);
              try {
                await handleRemoveMember(target);
              } catch (err) {
                flash(err instanceof Error ? err.message : tr('移除成员失败', 'Failed to remove member'));
              }
            }}
          >
            <Trash2 size={13} />
            <span>
              {memberContextMenu.confirmDelete
                ? tr('再点一次确认移除', 'Click again to confirm')
                : tr('移除成员', 'Remove Member')}
            </span>
          </button>
          </>}
        </div>
      )}

      {previewAttachment && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={previewAttachment.name}
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setPreviewAttachment(null);
            }
          }} onClick={() => setPreviewAttachment(null)}>
          <div
            className="modal"
            style={{ maxWidth: previewAttachment.mimeType?.startsWith('image/') ? 760 : 620 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                {previewAttachment.mimeType?.startsWith('image/') ? (
                  <ImageIcon size={15} />
                ) : (
                  <FileText size={15} />
                )}
                <h2 style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {previewAttachment.name}
                </h2>
                <span className="wb-mini-tag">{formatFileSize(previewAttachment.size)}</span>
              </div>
              <button
                type="button"
                className="mini-icon-btn"
                ref={previewClose}
                aria-label={tr('关闭预览', 'Close preview')}
                onClick={() => setPreviewAttachment(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ textAlign: previewAttachment.mimeType?.startsWith('image/') ? 'center' : 'left' }}>
              {previewAttachment.mimeType?.startsWith('image/') && previewAttachment.url ? (
                <img
                  src={previewAttachment.url}
                  alt={previewAttachment.name}
                  className="lightbox-img"
                />
              ) : previewAttachment.textContent ? (
                <pre className="att-preview-code">{previewAttachment.textContent}</pre>
              ) : (
                <div className="invite-empty">
                  该文件为二进制格式，已保存在本地路径：<code>{previewAttachment.savedPath || previewAttachment.name}</code>，发送后本地模型可直接读取。
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
