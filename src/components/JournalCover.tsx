import React, { useMemo } from 'react';
import { ChevronRight, FolderOpen, Layers, Sparkles } from 'lucide-react';
import type { WorkflowRun } from '../../shared/types';
import { BRAND } from '../brand';
import { useI18n } from '../i18n';
import { RinneMascot } from './RinneMascot';

/** Room summary shown on the welcome screen */
export interface CoverIssue {
  no: number;
  title: string;
  createdAt?: string;
  workspace: string;
  statusLabel: string;
  messageCount: number;
  requirement?: string;
}

/** A workflow step listed in the pipeline card */
export interface CoverStep {
  id: string;
  title: string;
  owner: string;
}

interface QuickAction {
  hint?: string;
  label: string;
  onPick: () => void;
}

interface JournalCoverProps {
  appMode?: 'simple' | 'pro';
  showRinne: boolean;
  issue: CoverIssue;
  memberCount: number;
  workflowName: string;
  steps: CoverStep[];
  quickActions: QuickAction[];
  onOpenSteps: () => void;
  runs: WorkflowRun[];
  /** click RINNE to talk to her */
  onTalkToRinne?: () => void;
  rinneBadge?: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 7-day message activity sparkline data across rooms */
function useDaily(runs: WorkflowRun[]) {
  return useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Array.from({ length: 7 }, (_, i) => ({ t: today.getTime() - (6 - i) * DAY_MS, n: 0 }));
    for (const run of runs) {
      for (const m of run.messages || []) {
        if (m.role === 'system') continue;
        const idx = Math.floor((new Date(m.createdAt).getTime() - days[0].t) / DAY_MS);
        if (idx >= 0 && idx < 7) days[idx].n += 1;
      }
    }
    return days;
  }, [runs]);
}

const QUICK_TONES = ['is-blue', 'is-indigo', 'is-green', 'is-amber'] as const;

/** Bespoke Apple SF-Symbol hierarchical / layered glyphs for Welcome Screen tiles */
const ApGlyphAgent: React.FC = () => (
  <svg className="ap-sf-glyph" viewBox="0 0 24 24" width="21" height="21" fill="none" aria-hidden="true">
    {/* Soft translucent '+' badge disc */}
    <circle cx="17.8" cy="7.4" r="4.1" fill="#ffffff" fillOpacity="0.28" />
    {/* Crisp rounded '+' */}
    <path
      d="M17.8 5.55v3.7M15.95 7.4h3.7"
      stroke="#ffffff"
      strokeWidth="1.85"
      strokeLinecap="round"
    />
    {/* Filled SF-style person head */}
    <circle cx="9.6" cy="8.2" r="3.45" fill="#ffffff" fillOpacity="0.96" />
    {/* Filled SF-style rounded shoulders */}
    <path
      d="M3.6 18.4c0-2.95 2.68-5.15 6-5.15s6 2.2 6 5.15c0 .72-.58 1.3-1.3 1.3H4.9c-.72 0-1.3-.58-1.3-1.3Z"
      fill="#ffffff"
      fillOpacity="0.96"
    />
  </svg>
);

const ApGlyphSpark: React.FC = () => (
  <svg className="ap-sf-glyph" viewBox="0 0 24 24" width="21" height="21" fill="none" aria-hidden="true">
    {/* Primary Apple Intelligence 4-point star */}
    <path
      d="M10.6 3.1c.52 3.82 1.98 5.28 5.8 5.8-3.82.52-5.28 1.98-5.8 5.8-.52-3.82-1.98-5.28-5.8-5.8 3.82-.52 5.28-1.98 5.8-5.8Z"
      fill="#ffffff"
      fillOpacity="0.98"
    />
    {/* Secondary companion star */}
    <path
      d="M17.3 12.6c.29 2.02 1.08 2.81 3.1 3.1-2.02.29-2.81 1.08-3.1 3.1-.29-2.02-1.08-2.81-3.1-3.1 2.02-.29 2.81-1.08 3.1-3.1Z"
      fill="#ffffff"
      fillOpacity="0.72"
    />
    {/* Subtle accent sparkle */}
    <path
      d="M6.4 15.8c.17 1.15.62 1.6 1.77 1.77-1.15.17-1.6.62-1.77 1.77-.17-1.15-.62-1.6-1.77-1.77 1.15-.17 1.6-.62 1.77-1.77Z"
      fill="#ffffff"
      fillOpacity="0.46"
    />
  </svg>
);

const ApGlyphBolt: React.FC = () => (
  <svg className="ap-sf-glyph" viewBox="0 0 24 24" width="21" height="21" fill="none" aria-hidden="true">
    {/* Soft radial energy halo */}
    <circle cx="12" cy="12" r="8.4" fill="#ffffff" fillOpacity="0.16" />
    {/* Sculpted SF bolt.fill */}
    <path
      d="M13.68 3.65c.46-.65 1.48-.24 1.36.55l-.85 5.45h3.56c.66 0 1.04.76.64 1.29l-7.07 9.41c-.46.65-1.48.24-1.36-.55l.85-5.45H7.25c-.66 0-1.04-.76-.64-1.29l7.07-9.41Z"
      fill="#ffffff"
      fillOpacity="0.98"
    />
  </svg>
);

const ApGlyphCanvas: React.FC = () => (
  <svg className="ap-sf-glyph" viewBox="0 0 24 24" width="21" height="21" fill="none" aria-hidden="true">
    {/* Bottom isometric layer (40% opacity) */}
    <path
      d="M4.55 15.82c-.68-.34-.68-1.3 0-1.64l1.35-.68 5.26 2.63c.53.27 1.15.27 1.68 0l5.26-2.63 1.35.68c.68.34.68 1.3 0 1.64l-6.61 3.31c-.53.27-1.15.27-1.68 0l-6.61-3.31Z"
      fill="#ffffff"
      fillOpacity="0.4"
    />
    {/* Middle isometric layer (70% opacity) */}
    <path
      d="M4.55 12.62c-.68-.34-.68-1.3 0-1.64l1.35-.68 5.26 2.63c.53.27 1.15.27 1.68 0l5.26-2.63 1.35.68c.68.34.68 1.3 0 1.64l-6.61 3.31c-.53.27-1.15.27-1.68 0l-6.61-3.31Z"
      fill="#ffffff"
      fillOpacity="0.7"
    />
    {/* Top crisp isometric diamond tile (98% opacity) */}
    <path
      d="M11.16 4.78c.53-.27 1.15-.27 1.68 0l6.61 3.31c.68.34.68 1.3 0 1.64l-6.61 3.31c-.53.27-1.15.27-1.68 0L4.55 9.73c-.68-.34-.68-1.3 0-1.64l6.61-3.31Z"
      fill="#ffffff"
      fillOpacity="0.98"
    />
  </svg>
);

const ApGlyphBrandLoop: React.FC = () => (
  <svg className="ap-sf-glyph" viewBox="0 0 36 36" width="30" height="30" fill="none" aria-hidden="true">
    {/* Translucent back infinity loop */}
    <path
      d="M12.2 12.4c-3.1 0-5.6 2.5-5.6 5.6s2.5 5.6 5.6 5.6c2.6 0 4.2-1.8 5.8-5.6 1.6-3.8 3.2-5.6 5.8-5.6 3.1 0 5.6 2.5 5.6 5.6s-2.5 5.6-5.6 5.6c-2.6 0-4.2-1.8-5.8-5.6-1.6-3.8-3.2-5.6-5.8-5.6Z"
      stroke="#ffffff"
      strokeOpacity="0.34"
      strokeWidth="5.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Crisp front luminous infinity ribbon */}
    <path
      d="M12.2 12.4c-3.1 0-5.6 2.5-5.6 5.6s2.5 5.6 5.6 5.6c2.6 0 4.2-1.8 5.8-5.6 1.6-3.8 3.2-5.6 5.8-5.6 3.1 0 5.6 2.5 5.6 5.6s-2.5 5.6-5.6 5.6c-2.6 0-4.2-1.8-5.8-5.6-1.6-3.8-3.2-5.6-5.8-5.6Z"
      stroke="#ffffff"
      strokeOpacity="0.96"
      strokeWidth="2.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * Apple macOS Sequoia style empty-room welcome view.
 * Clean centered hero, macOS grouped quick-action cards, and a System-Settings-inspired workflow card.
 */
export const JournalCover: React.FC<JournalCoverProps> = ({
  appMode = 'pro',
  showRinne,
  issue, memberCount,
  workflowName,
  steps,
  quickActions,
  onOpenSteps,
  runs,
  onTalkToRinne,
  rinneBadge,
}) => {
  const { isEn, tr } = useI18n();
  const days = useDaily(runs);
  const total7d = days.reduce((sum, d) => sum + d.n, 0);
  const maxDay = Math.max(1, ...days.map((d) => d.n));
  const brief = issue.requirement?.trim();
  const isDefaultTitle =
    !issue.title || issue.title === '新协作会话' || issue.title === 'New Session' || issue.title === BRAND.title;

  return (
    <section className="ap-welcome" aria-label={tr('工作台欢迎页', 'Studio Welcome')}>
      {/* Centered Hero */}
      <div className="ap-welcome-hero">
        {showRinne ? (
          <div className="ap-rinne-opt">
            <RinneMascot variant="hero" onClick={onTalkToRinne} badge={rinneBadge} />
          </div>
        ) : (
          <div className="ap-app-icon" aria-hidden="true">
            <ApGlyphBrandLoop />
          </div>
        )}

        <h1 className="ap-welcome-title">
          {isDefaultTitle
            ? tr('今天想一起做什么？', 'What shall we work on?')
            : issue.title}
        </h1>

        <p className="ap-welcome-sub">
          {brief
            ? brief
            : memberCount
              ? tr('在下方写下任务，用 @ 选择成员。也可以从示例开始。', 'Describe a task below and @ a member, or start with an example.')
              : tr('先邀请一位成员，再输入任务。你也可以先试填示例。', 'Invite a member to start chatting, or try an example first.')}
        </p>

        <div className="ap-welcome-pills">
          <span className="ap-meta-pill">
            <span className="ap-meta-pill-dot" />
            {tr(memberCount + ' 位成员', memberCount === 1 ? '1 member' : memberCount + ' members')}
          </span>
          {appMode === 'pro' && (
            <span className="ap-meta-pill">
              <FolderOpen size={12} />
              {issue.workspace}
            </span>
          )}
          {onTalkToRinne && (
            <button
              type="button"
              className="ap-assistant-pill"
              onClick={onTalkToRinne}
              title={tr('打开常驻助手 Rinne', 'Open Rinne Assistant')}
            >
              <Sparkles size={12} />
              <span>{tr('Rinne 助手', 'Rinne Assistant')}</span>
              {rinneBadge && <span className="ap-meta-pill-dot" style={{ background: 'var(--ap-red)' }} />}
            </button>
          )}
        </div>
      </div>

      {/* Quick Actions Grid */}
      <div className="ap-quick-grid">
        {quickActions.map((action, idx) => {
          const tone = QUICK_TONES[idx % QUICK_TONES.length];
          const Glyph = idx === 0 ? ApGlyphAgent : idx === 1 ? ApGlyphSpark : ApGlyphBolt;
          return (
            <button
              key={action.label}
              type="button"
              className="ap-quick-card"
              onClick={action.onPick}
            >
              <span className={`ap-quick-icon ${tone}`}>
                <Glyph />
              </span>
              <div className="ap-quick-body">
                <div className="ap-quick-title">{action.label}</div>
                <div className="ap-quick-hint">
                  {idx === 0
                    ? tr('连接本机 CLI、IDE 或桌面 AI', 'Connect CLI, IDE, or desktop AI')
                    : action.hint}
                </div>
              </div>
              <ChevronRight size={15} className="ap-quick-arrow" />
            </button>
          );
        })}
        <button type="button" className="ap-quick-card" onClick={onOpenSteps}>
          <span className="ap-quick-icon is-amber">
            <ApGlyphCanvas />
          </span>
          <div className="ap-quick-body">
            <div className="ap-quick-title">
              {appMode === 'simple'
                ? tr('打开快捷步骤流', 'Open Step Workflow')
                : tr('打开可视化画布', 'Open Workflow Canvas')}
            </div>
            <div className="ap-quick-hint">
              {isEn ? `${steps.length} active stages` : `当前模板 · ${steps.length} 个步骤`}
            </div>
          </div>
          <ChevronRight size={15} className="ap-quick-arrow" />
        </button>
      </div>

      {/* Active Workflow Grouped Card (macOS Settings style — Pro mode) */}
      {appMode === 'pro' && (
      <details className="ap-pipeline-card" onToggle={e => {
        const panel = e.currentTarget;
        if (!panel.open) return;
        const feed = panel.closest('.studio-feed');
        if (feed) {
          const offset = panel.getBoundingClientRect().top - feed.getBoundingClientRect().top;
          feed.scrollBy({ top: offset - 12, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        }
      }}>
        <summary className="ap-pipeline-head">
          <div className="ap-pipeline-title-wrap">
            <Layers size={14} style={{ color: 'var(--ap-accent)', flexShrink: 0 }} />
            <span className="ap-pipeline-title">{workflowName}</span>
            <span className="ap-pipeline-badge">
              {isEn ? `${steps.length} stages` : `${steps.length} 步`}
            </span>
          </div>
          <span className="ap-pipeline-link">
            <span>{tr('步骤预览', 'Preview steps')}</span>
            <ChevronRight size={14} />
          </span>
        </summary>

        {steps.length === 0 ? (
          <div className="ap-pipeline-foot">
            <span>{tr('打开可视化画布，添加第一个步骤。', 'Open the canvas to add the first step.')}</span>
          </div>
        ) : (
          <div className="ap-pipeline-list">
            {steps.map((step, i) => (
              <button key={step.id} type="button" className="ap-pipeline-row" onClick={onOpenSteps}>
                <span className="ap-step-idx">{i + 1}</span>
                <span className="ap-step-name">{step.title}</span>
                <span className="ap-step-owner">{step.owner}</span>
              </button>
            ))}
          </div>
        )}

        <div className="ap-pipeline-foot">
          <span>
            {tr(`近 7 日共 ${total7d} 条协作消息`, `${total7d} messages in last 7 days`)}
          </span>
          <div className="ap-sparkline" title={tr('近 7 日活跃度', '7-day activity')}>
            {days.map((d) => (
              <span
                key={d.t}
                className="ap-spark-bar"
                style={{
                  height: `${Math.max(18, Math.round((d.n / maxDay) * 100))}%`,
                  opacity: d.n > 0 ? 0.85 : 0.18,
                }}
              />
            ))}
          </div>
        </div>
      </details>
      )}
    </section>
  );
};
