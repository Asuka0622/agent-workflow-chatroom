import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Columns2, X } from 'lucide-react';
import type { ChatMessage } from '../../shared/types';
import { comparableReplies, comparisonPair } from '../replyComparison';
import { useI18n } from '../i18n';
import { MarkdownView } from './MarkdownView';
import { ComparisonDraft } from './ComparisonDraft';
import { MemberAvatar } from './MemberAvatar';

type Props = {
  msgs: ChatMessage[];
  preferred?: string;
  memberOf: (msg: ChatMessage) => { name: string; avatar?: string; color: string };
};

function ReadingPane({ msg, positions, label }: {
  msg: ChatMessage;
  positions: Map<string, number>;
  label: string;
}) {
  const pane = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = pane.current!;
    const restore = () => { el.scrollTop = positions.get(msg.id) ?? 0; };
    if (el.clientHeight) restore();
    else {
      const frame = requestAnimationFrame(restore);
      return () => cancelAnimationFrame(frame);
    }
  }, [msg.id, positions]);
  return <div ref={pane} onScroll={e => positions.set(msg.id, e.currentTarget.scrollTop)} className="reply-compare-text" role="region" tabIndex={0} aria-label={label}>
    <MarkdownView key={msg.id} content={msg.content} />
  </div>;
}

export function ReplyComparison({ msgs, preferred, memberOf }: Props) {
  const { tr } = useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const positions = useRef(new Map<string, number>());
  const [pair, setPair] = useState<readonly [string, string] | null>(null);
  const available = comparableReplies(msgs);
  const left = available.find(m => m.id === pair?.[0]);
  const right = available.find(m => m.id === pair?.[1]);
  const requested = !!pair;
  const open = !!left && !!right;
  useLayoutEffect(() => {
    if (!open) {
      if (requested) setPair(null);
      return;
    }
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, [open, requested]);

  function closeComparison() {
    dialog.current?.close();
    setPair(null);
    trigger.current?.focus({ preventScroll: true });
  }

  if (available.length < 2) return null;
  const title = tr('并排对比', 'Side by side');
  const swap = tr('交换左右两栏', 'Swap sides');
  const close = tr('关闭对比', 'Close comparison');
  return <>
    <button ref={trigger} type="button" className="reply-group-mode compare-trigger" aria-haspopup="dialog"
      onClick={() => setPair(comparisonPair(available, preferred))}>
      <Columns2 size={14} />{title}
    </button>
    {left && right && <dialog ref={dialog} className="reply-compare" aria-label={title}
      onCancel={e => { e.preventDefault(); closeComparison(); }}>
      <header>
        <Columns2 size={17} /><strong>{title}</strong>
        <span>{tr('独立滚动', 'Independent scrolling')}</span>
        <button type="button" title={swap} aria-label={swap} onClick={() => setPair([right.id, left.id])}>
          <ArrowLeftRight size={16} />
        </button>
        <button type="button" title={close + ' (Esc)'} aria-label={close} onClick={closeComparison}>
          <X size={17} />
        </button>
      </header>
      <div className="reply-compare-grid">
        {[left, right].map((msg, side) => {
          const other = side ? left : right;
          const who = memberOf(msg);
          const label = side ? tr('右栏', 'Right') : tr('左栏', 'Left');
          const name = (m: ChatMessage) => (available.indexOf(m) + 1) + ' · ' + memberOf(m).name;
          return <section key={side}>
            <div className="reply-compare-author">
              <MemberAvatar name={who.name} avatar={who.avatar} color={who.color} size={22} radius={6} />
              {available.length === 2 ? <strong>{name(msg)}</strong> :
                <select aria-label={label} value={msg.id} onChange={e => {
                  const id = e.target.value;
                  setPair(side ? [left.id, id] : [id, right.id]);
                }}>
                  {available.map(m => <option key={m.id} value={m.id} disabled={m === other}>{name(m)}</option>)}
                </select>}
            </div>
            <ReadingPane key={msg.id} msg={msg} label={label + ' · ' + who.name} positions={positions.current} />
          </section>;
        })}
      </div>
      <ComparisonDraft dialog={dialog} groupId={msgs[0].replyTo || msgs[0].id} />
    </dialog>}
  </>;
}
