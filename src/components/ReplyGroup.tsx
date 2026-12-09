import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Code2, Columns3, FileText, Rows3, Table2 } from 'lucide-react';
import type { ChatMessage } from '../../shared/types';
import { extractReplyBrief } from '../../shared/replyBrief';
import { useI18n } from '../i18n';
import { MemberAvatar } from './MemberAvatar';

/** A long reply shown as a concise chatroom brief by default, expanding into full Markdown on demand. */
export const FoldableContent: React.FC<{
  content: string;
  compact?: boolean;
  streaming?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}> = ({ content, compact = true, streaming = false, disabled = false, children }) => {
  const { tr } = useI18n();
  const [open, setOpen] = useState(false);

  const brief = useMemo(() => extractReplyBrief(content), [content]);

  // Full-text mode, error replies, or short natural chat replies render directly without extra chrome
  if (disabled || !compact || !brief.shouldCollapse) {
    return <div className="fold-content">{children}</div>;
  }

  // While streaming live, keep a calm bounded preview unless the user expanded it
  if (streaming && !open) {
    return (
      <div className="fold-content is-folded is-streaming-brief">
        <div className="fold-content-inner" style={{ maxHeight: 210 }}>
          {children}
        </div>
        <button
          type="button"
          className="fold-toggle"
          onClick={() => setOpen(true)}
        >
          <ChevronDown size={13} />
          <span>{tr('展开实时全文', 'Expand live stream')}</span>
        </button>
      </div>
    );
  }

  // Completed long reply in concise chatroom mode: clean brief card -> click to view full details
  if (!open) {
    return (
      <div className="chat-brief-card">
        <div className="chat-brief-text">{brief.summary}</div>
        {(brief.headings.length >= 2 || brief.codeBlocks > 0 || brief.hasTable) && (
          <div className="chat-brief-tags">
            {brief.headings.length >= 2 &&
              brief.headings.map((h, i) => (
                <span key={`${h}_${i}`} className="chat-brief-chip">
                  <FileText size={10} />
                  <span>{h}</span>
                </span>
              ))}
            {brief.codeBlocks > 0 && (
              <span className="chat-brief-chip is-meta">
                <Code2 size={10} />
                <span>{tr(`${brief.codeBlocks} 段代码`, `${brief.codeBlocks} code`)}</span>
              </span>
            )}
            {brief.hasTable && (
              <span className="chat-brief-chip is-meta">
                <Table2 size={10} />
                <span>{tr('含表格', 'Table')}</span>
              </span>
            )}
          </div>
        )}
        <div className="chat-brief-foot">
          <button
            type="button"
            className="chat-brief-expand-btn"
            onClick={() => setOpen(true)}
          >
            <ChevronDown size={13} />
            <span>
              {tr(
                `展开详情（约 ${brief.charCount.toLocaleString()} 字）`,
                `View details (~${brief.charCount.toLocaleString()} chars)`,
              )}
            </span>
          </button>
        </div>
      </div>
    );
  }

  // Expanded full Markdown view with easy top & bottom collapse pills
  const collapse = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.closest('.studio-ai-turn')?.scrollIntoView({ block: 'nearest' });
    setOpen(false);
  };

  return (
    <div className="fold-content is-expanded">
      <div className="chat-expanded-top">
        <button type="button" className="fold-toggle is-compact-top" onClick={collapse}>
          <ChevronUp size={12} />
          <span>{tr('收起为简洁版', 'Back to brief')}</span>
        </button>
      </div>
      <div className="fold-content-inner">{children}</div>
      <button type="button" className="fold-toggle" onClick={collapse}>
        <ChevronUp size={13} />
        <span>{tr('收起为简洁版', 'Collapse to brief')}</span>
      </button>
    </div>
  );
};

export type ChatItem = { kind: 'msg'; msg: ChatMessage } | { kind: 'group'; replyTo: string; msgs: ChatMessage[] };

/** Runs of 2+ replies to the same message of yours become one group; everything else stays as it is. */
export function groupReplies(messages: ChatMessage[]): ChatItem[] {
  const items: ChatItem[] = [];
  for (const msg of messages) {
    const last = items[items.length - 1];
    const key = msg.role === 'assistant' ? msg.replyTo : undefined;
    if (key && last?.kind === 'group' && last.replyTo === key) {
      last.msgs.push(msg);
    } else if (key && last?.kind === 'msg' && last.msg.role === 'assistant' && last.msg.replyTo === key) {
      items[items.length - 1] = { kind: 'group', replyTo: key, msgs: [last.msg, msg] };
    } else {
      items.push({ kind: 'msg', msg });
    }
  }
  return items;
}

const ALL_KEY = 'ag_reply_group_all';

interface ReplyGroupProps {
  msgs: ChatMessage[];
  render: (msg: ChatMessage) => React.ReactNode;
  memberOf: (msg: ChatMessage) => { name: string; avatar?: string; color: string };
}

/**
 * Several members answering the same message: stacks concise replies naturally like a real group chat
 * by default, or lets the user switch to tab-by-tab comparison with one click.
 */
export const ReplyGroup: React.FC<ReplyGroupProps> = ({ msgs, render, memberOf }) => {
  const { tr } = useI18n();
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(() => localStorage.getItem(ALL_KEY) !== '0');
  const lastId = msgs[msgs.length - 1].id;
  const shown = msgs.find((m) => m.id === picked) || msgs[msgs.length - 1];
  const people = new Set(msgs.map((m) => m.senderId)).size;
  const seen = useRef(new Set<string>(msgs.map((m) => m.id)));
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  // a reply that arrives while the reader is on another tab gets a dot
  useEffect(() => {
    const added = msgs.filter((m) => !seen.current.has(m.id)).map((m) => m.id);
    added.forEach((id) => seen.current.add(id));
    if (added.length && picked) setFresh((prev) => new Set([...prev, ...added]));
  }, [msgs, picked]);

  const toggleAll = () => {
    setAll((v) => {
      localStorage.setItem(ALL_KEY, v ? '0' : '1');
      return !v;
    });
  };

  return (
    <section className={`reply-group ${all ? 'is-all' : ''}`}>
      <header className="reply-group-head">
        <span className="reply-group-sum">
          {people > 1
            ? tr(`${people} 位成员回复了 ${msgs.length} 条`, `${people} members, ${msgs.length} replies`)
            : tr(`${msgs.length} 条回复`, `${msgs.length} replies`)}
        </span>
        <button type="button" className="reply-group-mode" onClick={toggleAll} title={all ? tr('切为分页标签一条条对比', 'Switch to tabs') : tr('像群聊一样依次平铺展示', 'Show all replies in stream')}>
          {all ? <Columns3 size={12} /> : <Rows3 size={12} />}
          {all ? tr('分页对比', 'Tabs') : tr('群聊平铺', 'Stream')}
        </button>
      </header>
      {!all && (
        <div className="reply-group-tabs" role="tablist">
          {msgs.map((m, i) => {
            const who = memberOf(m);
            const active = m.id === shown.id;
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`reply-tab ${active ? 'is-active' : ''} ${m.status === 'error' ? 'is-error' : ''}`}
                style={{ ['--tab-color' as string]: who.color }}
                onClick={() => {
                  setPicked(m.id === lastId && !picked ? null : m.id);
                  setFresh((prev) => {
                    const next = new Set(prev);
                    next.delete(m.id);
                    return next;
                  });
                }}
              >
                {msgs.length > people && <span className="reply-tab-no">{i + 1}</span>}
                <MemberAvatar name={who.name} avatar={who.avatar} color={who.color} size={16} radius={4} />
                <span className="reply-tab-name">{who.name}</span>
                {fresh.has(m.id) && <span className="reply-tab-new" title={tr('新回复', 'New reply')} />}
              </button>
            );
          })}
        </div>
      )}
      <div className="reply-group-body">{all ? msgs.map((m) => <React.Fragment key={m.id}>{render(m)}</React.Fragment>) : render(shown)}</div>
    </section>
  );
};
