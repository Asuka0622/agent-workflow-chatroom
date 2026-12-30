import React, { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type { ChatMessage } from '../../shared/types';
import { useI18n } from '../i18n';
import { findRanges, matchingMessages, nextMatch } from '../messageSearch';

export const SearchTarget = React.createContext<{ id: string } | null>(null);

function reveal(feed: HTMLElement, id: string, query: string) {
  const row = Array.from(feed.querySelectorAll<HTMLElement>('[data-chat-id]')).find(el => el.dataset.chatId === id);
  if (!row) return;
  row.dataset.findActive = 'true';
  const body = row.querySelector<HTMLElement>('.studio-user-text, .fold-content .md-view, .studio-sys-event .md-view');
  const ranges = body ? findRanges(body, query) : [];
  if (typeof Highlight !== 'undefined' && CSS.highlights) {
    const marks = new Highlight();
    ranges.forEach(range => marks.add(range));
    CSS.highlights.set('chat-match', marks);
  }
  const first = ranges[0];
  const box = first?.startContainer.parentElement?.closest<HTMLElement>('pre, .reply-table');
  if (box) {
    const rect = first.getBoundingClientRect();
    const outer = box.getBoundingClientRect();
    if (rect.top < outer.top || rect.bottom > outer.bottom) box.scrollTop += rect.top - outer.top - box.clientHeight / 2;
    if (rect.left < outer.left || rect.right > outer.right) box.scrollLeft += rect.left - outer.left - 12;
  }
  const rect = (first ?? row).getBoundingClientRect();
  feed.scrollTop += rect.top - feed.getBoundingClientRect().top - feed.clientHeight * 0.35;
  feed.dispatchEvent(new Event('scroll'));
  return () => {
    delete row.dataset.findActive;
    if (typeof CSS !== 'undefined') CSS.highlights?.delete('chat-match');
  };
}

const Bookmarks = React.createContext<{ ids: Set<string>; toggle(id: string): void } | null>(null);

export function BookmarkButton({ id }: { id: string }) {
  const state = React.useContext(Bookmarks);
  const { tr } = useI18n();
  if (!state) return null;
  const saved = state.ids.has(id);
  const label = saved ? tr('取消收藏', 'Remove bookmark') : tr('收藏消息', 'Bookmark message');
  return <button type="button" className="chat-bookmark" title={label} aria-label={label}
    aria-pressed={saved} onClick={() => state.toggle(id)}>
    <Bookmark size={14} fill={saved ? 'currentColor' : 'none'} />
  </button>;
}

function readBookmarks(key: string) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(value)) return new Set<string>(value.filter(id => typeof id === 'string'));
  } catch { /* Local storage may be unavailable. */ }
  return new Set<string>();
}

export function MessageSearch({ roomId, api, feed, messages, enabled, children }: {
  roomId: string;
  api: React.Ref<{ open(): void }>;
  feed: React.RefObject<HTMLDivElement | null>;
  messages: ChatMessage[];
  enabled: boolean;
  children: React.ReactNode;
}) {
  const { tr } = useI18n();
  // The parent keys this component by room, so switching rooms resets both filters and IDs.
  const storageKey = 'ag_bookmarks:' + roomId;
  const [ids, setIds] = useState(() => readBookmarks(storageKey));
  const [savedOnly, filterSaved] = useState(false);
  const [temporary, setTemporary] = useState(false);
  const bookmarks = useMemo(() => ({
    ids,
    toggle(id: string) {
      const next = new Set(ids);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setIds(next);
      try {
        if (next.size) localStorage.setItem(storageKey, JSON.stringify([...next]));
        else localStorage.removeItem(storageKey);
        setTemporary(false);
      } catch { setTemporary(true); }
    }
  }), [ids, storageKey]);
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState('');
  const [choice, choose] = useState<string | null>(null);
  const [revision, repeat] = useState(0);
  const shown = visible && enabled;
  const matches = useMemo(() => shown ? matchingMessages(messages, query, savedOnly ? ids : undefined) : [], [messages, query, shown, savedOnly, ids]);
  const index = Math.max(0, matches.findIndex(m => m.id === choice));
  const id = matches[index]?.id;
  const target = useMemo(() => id ? { id, query, revision } : null, [id, query, revision]);

  function focusSearch() {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }
  const open = React.useCallback(() => {
    if (!enabled) return;
    if (input.current) return focusSearch();
    previous.current = document.activeElement as HTMLElement;
    setVisible(true);
  }, [enabled]);
  useImperativeHandle(api, () => ({ open }), [open]);
  useLayoutEffect(() => {
    if (shown) focusSearch();
    if (!enabled) setVisible(false);
    function shortcut(e: KeyboardEvent) {
      if (!enabled || e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey ||
          !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f') return;
      const source = e.target;
      if (source instanceof Element && source !== document.body &&
          (!feed.current?.closest('.studio-main')?.contains(source) || source.closest('[role="dialog"], dialog'))) return;
      e.preventDefault();
      open();
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [shown, enabled, feed, open]);

  useLayoutEffect(() => {
    if (!target) return;
    let clear: (() => void) | undefined;
    // Wait for the matching member tab and full Markdown to mount.
    const frame = requestAnimationFrame(() => {
      if (feed.current) clear = reveal(feed.current, target.id, target.query);
    });
    return () => { cancelAnimationFrame(frame); clear?.(); };
  }, [target, feed]);

  function move(step: number) {
    if (!matches.length) return;
    choose(matches[nextMatch(index, matches.length, step)].id);
    repeat(v => v + 1);
  }
  function close() {
    setVisible(false);
    filterSaved(false);
    previous.current?.focus({ preventScroll: true });
  }
  const label = tr('查找消息', 'Find messages');
  const filterLabel = tr('只看收藏', 'Bookmarks only');
  return <Bookmarks.Provider value={bookmarks}><SearchTarget.Provider value={target}>
    {temporary && <div className="bookmark-notice" role="alert">{tr('无法保存收藏，更改仅在当前页面有效', 'Bookmarks could not be saved. Changes are temporary.')}</div>}
    {shown && <div className="conversation-search" role="search" aria-label={label} onKeyDown={e => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) { e.stopPropagation(); return; }
      if (e.key === 'Escape' || (e.key === 'Enter' && e.target === input.current)) {
        e.stopPropagation();
        e.preventDefault();
        if (e.key === 'Escape') close();
        else move(e.shiftKey ? -1 : 1);
      }
    }}>
      <Search size={15} />
      <input ref={input} aria-label={label} placeholder={savedOnly ? tr('查找收藏消息', 'Find bookmarked messages') : tr('在当前会话中查找', 'Find in this conversation')}
        defaultValue={query} onCompositionEnd={e => { setQuery(e.currentTarget.value); choose(null); }}
        onChange={e => {
          if (!(e.nativeEvent as InputEvent).isComposing) { setQuery(e.currentTarget.value); choose(null); }
        }} />
      <button type="button" className="bookmark-filter" aria-pressed={savedOnly} title={filterLabel}
        onClick={() => { filterSaved(!savedOnly); choose(null); focusSearch(); }}>
        <Bookmark size={13} fill={savedOnly ? 'currentColor' : 'none'} />{filterLabel}
      </button>
      <span role="status">{matches.length ? (index + 1) + ' / ' + matches.length : query.trim() ? tr('无匹配消息', 'No matches') : savedOnly ? tr('暂无收藏', 'No bookmarks') : ''}</span>
      <button type="button" disabled={!matches.length} title={tr('上一条 (Shift+Enter)', 'Previous (Shift+Enter)')} onClick={() => move(-1)}><ChevronUp size={16} /></button>
      <button type="button" disabled={!matches.length} title={tr('下一条 (Enter)', 'Next (Enter)')} onClick={() => move(1)}><ChevronDown size={16} /></button>
      <button type="button" title={tr('关闭查找 (Esc)', 'Close search (Esc)')} onClick={close}><X size={15} /></button>
    </div>}
    {children}
  </SearchTarget.Provider></Bookmarks.Provider>;
}
