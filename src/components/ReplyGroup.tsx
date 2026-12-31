import { ReplyComparison } from './ReplyComparison';
import { SearchTarget } from './MessageSearch';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Code2, Columns3, FileText, Rows3, Table2 } from 'lucide-react';
import type { ChatMessage } from '../../shared/types';
import { extractReplyBrief } from '../../shared/replyBrief';
import { useI18n } from '../i18n';
import { MemberAvatar } from './MemberAvatar';

/** A long reply shown as a concise chatroom brief by default, expanding into full Markdown on demand. */
export const FoldableContent: React.FC<{
  messageId?: string;
  content: string;
  compact?: boolean;
  streaming?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}> = ({ messageId, content, compact = true, streaming = false, disabled = false, children }) => {
  const { tr } = useI18n();
  const [open, setOpen] = useState(false);
  const target = React.useContext(SearchTarget);
  React.useLayoutEffect(() => {
    if (target && target.id === messageId) setOpen(true);
  }, [target, messageId]);

  const action = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  const destination = useRef<number | 'table' | 'code' | null>(null);
  const jump = (to: number | 'table' | 'code') => {
    destination.current = to;
    toggle();
  };
  const toggle = () => {
    restore.current = true;
    setOpen(value => !value);
  };
  React.useLayoutEffect(() => {
    if (!restore.current) return;
    restore.current = false;
    const button = action.current;
    if (!button) return;
    const target = destination.current;
    destination.current = null;
    const body = button.closest('.fold-content');
    const section = typeof target === 'number'
      ? body?.querySelectorAll<HTMLElement>('h1,h2,h3,h4')[target]
      : target === 'table' ? body?.querySelector<HTMLElement>('.reply-table-frame, .reply-table')
      : target === 'code' ? body?.querySelector<HTMLElement>('.reply-code') : null;
    if (section) section.tabIndex = -1;
    (section || button).focus({ preventScroll: true });
    const feed = button.closest('.studio-feed');
    const turn = button.closest('.studio-ai-turn');
    if (feed && turn) {
      const top = (section || turn).getBoundingClientRect().top - feed.getBoundingClientRect().top;
      const end = feed.scrollHeight - feed.clientHeight;
      const start = feed.scrollTop + top - 8;
      // Avoid leaving a small sliver of the final card behind the composer.
      const target = !open && end - start < 100 ? end : start;
      feed.scrollTo({ top: target, behavior: 'instant' });
    } else button.scrollIntoView({ block: 'nearest' });
  }, [open]);

  const brief = useMemo(() => disabled || !compact ? null : extractReplyBrief(content, !streaming), [content, disabled, compact, streaming]);

  // Full-text mode, error replies, or short natural chat replies render directly without extra chrome
  if (!brief?.shouldCollapse) {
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
          ref={action} aria-expanded={false} onClick={toggle}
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
        <div className="chat-brief-text" style={{whiteSpace:"pre-line"}}>{brief.summary}</div>
        {(brief.headings.length >= 2 || brief.codeBlocks > 0 || brief.hasTable) && (
          <div className="chat-brief-tags">
            {brief.headings.length >= 2 &&
              brief.headings.map((h, i) => (
                <button key={`${h}_${i}`} type="button" title={h} className="chat-brief-chip" onClick={() => jump(i)}>
                  <FileText size={10} />
                  <span>{h}</span>
                </button>
              ))}
            {brief.codeBlocks > 0 && (
              <button type="button" className="chat-brief-chip is-meta" onClick={() => jump('code')}>
                <Code2 size={10} />
                <span>{tr(`${brief.codeBlocks} 段代码`, `${brief.codeBlocks} code`)}</span>
              </button>
            )}
            {brief.hasTable && (
              <button type="button" className="chat-brief-chip is-meta" onClick={() => jump('table')}>
                <Table2 size={10} />
                <span>{tr('含表格', 'Table')}</span>
              </button>
            )}
          </div>
        )}
        <div className="chat-brief-foot">
          <button
            type="button"
            className="chat-brief-expand-btn"
            ref={action} aria-expanded={false} onClick={toggle}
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


  return (
    <div className="fold-content is-expanded">
      <div className="chat-expanded-top">
        <button type="button" className="fold-toggle is-compact-top" ref={action} aria-expanded={true} onClick={toggle}>
          <ChevronUp size={12} />
          <span>{tr('收起为简洁版', 'Back to brief')}</span>
        </button>
      </div>
      <div className="fold-content-inner">{children}</div>
      <button type="button" className="fold-toggle" aria-expanded={true} onClick={toggle}>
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
  const target = React.useContext(SearchTarget);
  const match = !all && target && msgs.some(m => m.id === target.id) ? target : null;
  React.useLayoutEffect(() => {
    if (match) setPicked(match.id);
  }, [match]);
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
        <ReplyComparison msgs={msgs} memberOf={memberOf} preferred={all ? undefined : shown.id} />
        <button type="button" className="reply-group-mode" onClick={toggleAll} title={all ? tr('切为分页标签一条条对比', 'Switch to tabs') : tr('像群聊一样依次平铺展示', 'Show all replies in stream')}>
          {all ? <Columns3 size={12} /> : <Rows3 size={12} />}
          {all ? tr('分页查看', 'Tabs') : tr('群聊平铺', 'Stream')}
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
