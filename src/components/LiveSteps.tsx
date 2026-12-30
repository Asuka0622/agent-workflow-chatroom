import React, { useRef, useState } from 'react';
import {
  AlertTriangle, ArrowDown,
  Bot,
  Brain,
  Check,
  ChevronRight,
  FileText,
  Globe,
  ListChecks,
  Loader2,
  PencilLine,
  Plug,
  Search,
  SquareTerminal,
  Wrench,
} from 'lucide-react';
import type { ChatMessage, LiveStep } from '../../shared/types';
import { useI18n } from '../i18n';
import { MarkdownView } from './MarkdownView';

const KIND_ICON: Record<LiveStep['kind'], React.ReactNode> = {
  read: <FileText size={12} />,
  edit: <PencilLine size={12} />,
  command: <SquareTerminal size={12} />,
  search: <Search size={12} />,
  web: <Globe size={12} />,
  mcp: <Plug size={12} />,
  agent: <Bot size={12} />,
  plan: <ListChecks size={12} />,
  think: <Brain size={12} />,
  other: <Wrench size={12} />,
};

const StatusIcon: React.FC<{ status: LiveStep['status'] }> = ({ status }) =>
  status === 'running' ? (
    <Loader2 size={12} className="spin" />
  ) : status === 'error' ? (
    <AlertTriangle size={12} />
  ) : (
    <Check size={12} />
  );

/** One step; click to see what it did (the change, the command output, the plan). */
const StepRow: React.FC<{ step: LiveStep; defaultOpen?: boolean }> = ({ step, defaultOpen }) => {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const hasDetail = Boolean(step.detail?.trim());
  return (
    <li className={`live-step is-${step.status} kind-${step.kind}`}>
      <button
        type="button"
        className="live-step-head"
        onClick={() => hasDetail && setOpen((v) => !v)}
        aria-expanded={hasDetail ? open : undefined}
        disabled={!hasDetail}
      >
        <span className="live-step-status">
          <StatusIcon status={step.status} />
        </span>
        <span className="live-step-kind">{KIND_ICON[step.kind]}</span>
        <span className="live-step-title">{step.title}</span>
        {hasDetail && <ChevronRight size={12} className={`live-step-chev ${open ? 'is-open' : ''}`} />}
      </button>
      {open && hasDetail && (
        <pre className={`live-step-detail ${step.kind === 'edit' ? 'is-diff' : ''}`}>
          {step.kind === 'edit'
            ? step.detail!.split('\n').map((l, i) => (
                <span key={i} className={l.startsWith('+ ') ? 'add' : l.startsWith('- ') ? 'del' : undefined}>
                  {l}
                  {'\n'}
                </span>
              ))
            : step.detail}
        </pre>
      )}
    </li>
  );
};

const LiveMarkdown = React.memo(MarkdownView);

function LiveText({ text }: { text: string }) {
  const { tr } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  // Keep a stable snapshot while reading, even if the server trims the start of a long stream.
  const [snapshot, pause] = useState<string | null>(null);
  const following = snapshot === null;
  React.useLayoutEffect(() => {
    const el = box.current;
    if (el && following) el.scrollTop = el.scrollHeight;
  }, [text, following]);

  return <div className="stream-window">
    <div className="live-text" ref={box} role="region" tabIndex={0}
      aria-label={tr('实时回复', 'Live reply')}
      onScroll={e => {
        const el = e.currentTarget;
        const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
        if (gap <= 6) pause(null);
        else if (following) pause(text);
      }}>
      <LiveMarkdown content={snapshot ?? text} />
    </div>
    {!following && <button type="button" className="stream-resume" onClick={() => {
      pause(null);
      box.current?.focus({ preventScroll: true });
    }}>
      <ArrowDown size={13} />{snapshot === text ? tr('继续跟随', 'Resume') : tr('回到最新', 'Latest')}
    </button>}
  </div>;
}

/** While a member is working: the steps so far (newest at the bottom) and the reply as it is written. */
export const LiveProgress: React.FC<{ msg: ChatMessage }> = ({ msg }) => {
  const { tr } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const steps = msg.steps || [];
  const shown = showAll ? steps : steps.slice(-5);


  if (!steps.length && !msg.liveText) return null;
  return (
    <div className="live-progress">
      {steps.length > 0 && (
        <div className="live-steps-wrap">
          {steps.length > 5 && (
            <button type="button" className="live-steps-more" onClick={() => setShowAll((v) => !v)}>
              {showAll ? tr('只看最近 5 步', 'Latest 5 only') : tr(`前面还有 ${steps.length - 5} 步`, `${steps.length - 5} earlier steps`)}
            </button>
          )}
          <ol className="live-steps">
            {shown.map((s) => (
              <StepRow key={s.id} step={s} />
            ))}
          </ol>
        </div>
      )}
      {msg.liveText && <LiveText text={msg.liveText} />}
    </div>
  );
};

/** After the reply: what the member did, folded. */
export const StepsReview: React.FC<{ steps: LiveStep[] }> = ({ steps }) => {
  const { tr } = useI18n();
  const edits = steps.filter((s) => s.kind === 'edit').length;
  const commands = steps.filter((s) => s.kind === 'command').length;
  const failed = steps.filter((s) => s.status === 'error').length;
  const parts = [
    edits ? tr(`改了 ${edits} 处`, `${edits} edits`) : '',
    commands ? tr(`运行 ${commands} 条命令`, `${commands} commands`) : '',
    failed ? tr(`${failed} 步失败`, `${failed} failed`) : '',
  ].filter(Boolean);
  return (
    <details className="steps-review">
      <summary>
        <ListChecks size={12} />
        <span>
          {tr(`工作过程（${steps.length} 步）`, `Work steps (${steps.length})`)}
          {parts.length > 0 && <em> · {parts.join(' · ')}</em>}
        </span>
      </summary>
      <ol className="live-steps">
        {steps.map((s) => (
          <StepRow key={s.id} step={s} />
        ))}
      </ol>
    </details>
  );
};
