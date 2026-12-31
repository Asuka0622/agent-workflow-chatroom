import { HistoryNavigation } from './HistoryWindow';
import { completedReplies } from '../replyPhase';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import type { ChatMessage } from '../../shared/types';
import { useI18n } from '../i18n';

type Props = {
  feed: React.RefObject<HTMLDivElement | null>;
  messages: ChatMessage[];
  fresh: boolean;
};

// Mounted per room so a paused feed and its unread marker never leak to the next room.
export function FeedNavigation({ feed, messages, fresh }: Props) {
  const { tr } = useI18n();
  const history = React.useContext(HistoryNavigation);
  const nav = useRef(history);
  useLayoutEffect(() => { nav.current = history; }, [history]);
  const latest = useRef(messages);
  const [pausedAt, setPausedAt] = useState<ChatMessage[] | null>(null);
  const following = useRef(true);
  useLayoutEffect(() => {
    const done = completedReplies(latest.current, messages);
    latest.current = messages;
    if (!done.length || !feed.current || !following.current ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const ids = new Set(done.map(m => m.id));
    for (const row of feed.current.querySelectorAll<HTMLElement>('.studio-ai-turn[data-chat-id]')) {
      if (row.dataset.chatId && ids.has(row.dataset.chatId)) {
        row.animate?.([{ opacity: 0.68 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
      }
    }
  }, [feed, messages]);

  function resume() {
    nav.current?.resume();
    following.current = true;
    setPausedAt(null);
    const el = feed.current;
    if (el) el.scrollTop = el.scrollHeight;
  }

  useLayoutEffect(() => {
    const el = feed.current;
    if (!el) return;
    if (fresh) {
      el.scrollTop = 0;
      setPausedAt(null);
      return;
    }
    resume();
    let frame = 0;
    const sync = () => {
      if (!el.clientHeight) return;
      const atEnd = !nav.current?.inHistory && el.scrollHeight - el.clientHeight - el.scrollTop <= 8;
      if (following.current === atEnd) return;
      following.current = atEnd;
      if (atEnd) nav.current?.resume();
      else nav.current?.pause();
      setPausedAt(atEnd ? null : latest.current);
    };
    const resize = () => {
      if (!el.clientHeight || frame) return;
      if (following.current && !nav.current?.inHistory) el.scrollTop = el.scrollHeight;
      else sync();
    };
    // A fold, code wrap, or log disclosure is a reading action, not new output.
    const reading = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest(
        '.fold-toggle, .chat-brief-card button, .reply-code-tools button[aria-expanded], .reply-code-tools button[aria-pressed], summary'
      )) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { frame = 0; sync(); });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    el.addEventListener('scroll', sync, { passive: true });
    el.addEventListener('click', reading, true);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener('scroll', sync);
      el.removeEventListener('click', reading, true);
    };
  }, [feed, fresh]);

  if ((!pausedAt && !history?.inHistory) || fresh) return null;
  const seen = new Map((pausedAt ?? messages).filter(m => m.role === 'assistant').map(m => [m.id, m]));
  let added = 0;
  let updated = false;
  for (const msg of messages) {
    if (msg.role !== 'assistant') continue;
    const before = seen.get(msg.id);
    if (!before) added++;
    else if (msg.status !== before.status || msg.liveText !== before.liveText || msg.content !== before.content) updated = true;
  }
  const label = added ? tr(`${added} 条新回复`, `${added} new ${added === 1 ? 'reply' : 'replies'}`)
    : updated ? tr('回复有更新', 'Reply updated') : tr('回到最新', 'Jump to latest');
  return <div className="feed-return">
    <button type="button" onClick={resume} title={tr('回到最新消息', 'Jump to latest message')}
      data-unread={added > 0 || updated} aria-controls="conversation-feed">
      <ArrowDown size={15} aria-hidden="true"/><span aria-live="polite">{label}</span>
    </button>
  </div>;
}
