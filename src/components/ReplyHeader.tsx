import React, { useRef, useState } from 'react';
import { BookOpen, Check, ChevronDown, Copy, MoreHorizontal, RotateCcw, Terminal } from 'lucide-react';
import type { ChatMessage } from '../../shared/types';
import { useI18n } from '../i18n';
import { estimateInlineTokens, formatCompactTokens, formatTime, formatTokenTooltip } from '../messageFormatting';
import { BookmarkButton } from './MessageSearch';

export function ReplyHeader({msg, children, quote, copied, onCopy, onArchive, onRerun, issue}: {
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
