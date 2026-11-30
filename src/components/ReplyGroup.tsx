import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Columns3, Rows3 } from 'lucide-react';
import type { ChatMessage } from '../../shared/types';
import { useI18n } from '../i18n';
import { MemberAvatar } from './MemberAvatar';

/** Replies taller than this are folded, showing FOLDED_HEIGHT with a "show all" button. */
const FOLD_OVER = 460;
const FOLDED_HEIGHT = 320;

/** A long reply, folded until the reader asks for the rest. */
export const FoldableContent: React.FC<{ chars: number; disabled?: boolean; children: React.ReactNode }> = ({
  chars,
  disabled,
  children,
}) => {
  const { tr } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || disabled) return;
    const measure = () => setTall(el.scrollHeight > FOLD_OVER);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [disabled]);

  const folded = tall && !open && !disabled;
  return (
    <div className={`fold-content ${folded ? 'is-folded' : ''}`}>
      <div ref={ref} className="fold-content-inner" style={folded ? { maxHeight: FOLDED_HEIGHT } : undefined}>
        {children}
      </div>
      {tall && !disabled && (
        <button
          type="button"
          className="fold-toggle"
          onClick={(e) => {
            // folding back up: keep the reply's top in view
            if (open) e.currentTarget.closest('.studio-ai-turn')?.scrollIntoView({ block: 'nearest' });
            setOpen((v) => !v);
          }}
        >
          {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          {open ? tr('收起', 'Show less') : tr(`展开全文（约 ${chars.toLocaleString()} 字）`, `Show all (~${chars.toLocaleString()} chars)`)}
        </button>
      )}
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
 * Several members answering the same message: one card with a tab per reply, so they can be read one
 * at a time. Follows the newest reply until the reader picks one; "all" shows them stacked as before.
 */
export const ReplyGroup: React.FC<ReplyGroupProps> = ({ msgs, render, memberOf }) => {
  const { tr } = useI18n();
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(() => localStorage.getItem(ALL_KEY) === '1');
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
        <button type="button" className="reply-group-mode" onClick={toggleAll} title={all ? tr('一条一条看', 'One at a time') : tr('全部按顺序铺开', 'Show all, stacked')}>
          {all ? <Columns3 size={12} /> : <Rows3 size={12} />}
          {all ? tr('分开看', 'Tabs') : tr('全部展开', 'Show all')}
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
