import React, { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { adjacentStart, anchorAt, HISTORY_PAGE_SIZE, historyRange, indexGroups, type PageAnchor } from '../historyPage';
import { SearchTarget } from './MessageSearch';
import type { ChatItem } from '../historyPage';

type Feed = React.RefObject<HTMLDivElement | null>;
type Navigation = { inHistory: boolean; pause(): void; resume(): void };
export const HistoryNavigation = createContext<Navigation | null>(null);
type View = { items: ChatItem[]; start: number; end: number; page(direction: -1 | 1, keyboard: boolean): void };
const HistoryView = createContext<View | null>(null);

function renderedRows(feed: HTMLElement) {
  return Array.from(feed.querySelectorAll<HTMLElement>('[data-chat-id]'));
}
type Restore = { id?: string; offset: number; keyboard: boolean; direction: -1 | 1 };

// Kept inside the room-keyed MessageSearch so page, reading position and find targets reset together.
export function HistoryWindow({ items, feed, children }: {
  items: ChatItem[]; feed: Feed; children: React.ReactNode;
}) {
  const positions = useMemo(() => items.length > HISTORY_PAGE_SIZE ? indexGroups(items) : new Map<string, number>(), [items]);
  const [anchor, setAnchor] = useState<PageAnchor | null>(null);
  const { start, end } = historyRange(items.length, positions, anchor);
  const restore = useRef<Restore | null>(null);
  const jumpToEnd = useRef(false);
  const search = useContext(SearchTarget);
  const lastSearch = useRef<typeof search>(null);

  useLayoutEffect(() => {
    if (lastSearch.current === search) return;
    lastSearch.current = search;
    if (!search || items.length <= HISTORY_PAGE_SIZE) return;
    const i = positions.get(search.id);
    if (i === undefined) return;
    // The existing finder scrolls/highlights on the next animation frame. Mount this page first.
    restore.current = null;
    setAnchor(anchorAt(items, i < start || i >= end ? i - Math.floor(HISTORY_PAGE_SIZE / 2) : start));
  }, [search, positions, items, start, end]);

  function page(direction: -1 | 1, keyboard: boolean) {
    const el = feed.current;
    if (!el) return;
    const rows = renderedRows(el);
    const boundary = direction < 0 ? rows[0] : rows[rows.length - 1];
    restore.current = { id: boundary?.dataset.chatId, offset: (boundary?.getBoundingClientRect().top ?? 0) - el.getBoundingClientRect().top, keyboard, direction };
    setAnchor(anchorAt(items, adjacentStart(start, direction)));
  }
  useLayoutEffect(() => {
    if (jumpToEnd.current && !anchor && feed.current) {
      jumpToEnd.current = false;
      feed.current.scrollTo({ top: feed.current.scrollHeight, behavior: 'instant' });
      feed.current.dispatchEvent(new Event('scroll'));
    }
    const wanted = restore.current;
    if (!wanted || !feed.current) return;
    restore.current = null;
    const el = feed.current;
    const rows = renderedRows(el);
    const row = rows.find(r => r.dataset.chatId === wanted.id);
    if (row) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - wanted.offset;
    else el.scrollTop = wanted.direction < 0 ? el.scrollHeight : 0;
    // A reader using Enter/Space should land at the shared boundary, not lose focus when a pager disappears.
    if (wanted.keyboard) {
      const focus = row ?? (wanted.direction < 0 ? rows.at(-1) : rows[0]);
      if (focus) { focus.tabIndex = -1; focus.focus({ preventScroll: true }); }
    }
    el.dispatchEvent(new Event('scroll'));
  }, [start, end, anchor, feed]);

  const nav: Navigation = {
    inHistory: end < items.length,
    pause() { if (!anchor && items.length) setAnchor(anchorAt(items, start)); },
    resume() { if (anchor) { restore.current = null; jumpToEnd.current = true; setAnchor(null); } },
  };
  return <HistoryNavigation.Provider value={nav}><HistoryView.Provider value={{ items, start, end, page }}>
    {children}
  </HistoryView.Provider></HistoryNavigation.Provider>;
}

export function HistoryRows({ render }: { render(item: ChatItem): React.ReactNode }) {
  const { tr } = useI18n();
  const view = useContext(HistoryView);
  if (!view) throw new Error('HistoryRows needs HistoryWindow');
  const { items, start, end, page } = view;
  const pager = (direction: -1 | 1) => <button type="button" className="btn btn-sm history-page-button"
    aria-controls="conversation-feed" onClick={e => page(direction, e.detail === 0)}>
    {direction < 0 ? tr('查看更早记录', 'Show earlier history') : tr('查看较新记录', 'Show newer history')}
    {' · '}{tr(`第 ${start + 1}–${end} 组，共 ${items.length} 组`, `groups ${start + 1}–${end} of ${items.length}`)}
  </button>;
  return <>{start > 0 && pager(-1)}{items.slice(start, end).map(render)}{end < items.length && pager(1)}</>;
}
