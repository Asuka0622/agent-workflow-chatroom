import React, { useEffect, useRef, useState } from 'react';
import { BellRing, Brain, Clock, Eraser, Eye, Send, Settings2, Square, Trash2, X } from 'lucide-react';
import type { AssistantAction, AssistantTurn, BriefingItem, ProviderConfig } from '../../shared/types';
import { api, type AssistantView } from '../api';
import { useI18n } from '../i18n';
import { MarkdownView } from './MarkdownView';

interface RinneAssistantProps {
  view: AssistantView | null;
  onView: (view: AssistantView) => void;
  providers: ProviderConfig[];
  /** what happened while the user was away (shown on top until dismissed) */
  briefing: BriefingItem[];
  onDismissBriefing: () => void;
  onOpenRoom: (roomId: string) => void;
  /** the room the user has open: "this room" for her */
  activeRoomId?: string;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  /** the user is typing to her: she looks like she is listening */
  onTyping: (typing: boolean) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const QUICK_ASKS = ['现在各房间都在干嘛？', '有什么等我处理的？', '盯着这个房间，出错了叫我'];

const ACTION_ICON: Partial<Record<AssistantAction['type'], React.ReactNode>> = {
  send: <Send size={12} />,
  open: <Eye size={12} />,
  watch: <BellRing size={12} />,
  unwatch: <BellRing size={12} />,
  schedule: <Clock size={12} />,
  unschedule: <Clock size={12} />,
  stop: <Square size={12} />,
};

/** The small private window where you talk with RINNE. */
export const RinneAssistant: React.FC<RinneAssistantProps> = ({
  view,
  onView,
  providers,
  briefing,
  onDismissBriefing,
  onOpenRoom,
  activeRoomId,
  busy,
  onBusy,
  onTyping,
  onClose,
  onToast,
}) => {
  const { tr } = useI18n();
  const [input, setInput] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [memoryDraft, setMemoryDraft] = useState('');
  const [deciding, setDeciding] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const turns = view?.state.turns || [];

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [turns.length, busy, briefing.length]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || busy) return;
    setInput('');
    onTyping(false);
    onBusy(true);
    // show her "thinking" right away; the server answers when she is done
    if (view) {
      const at = new Date().toISOString();
      onView({
        ...view,
        state: {
          ...view.state,
          turns: [
            ...view.state.turns,
            { id: `local-u-${at}`, role: 'user', content, at, status: 'done' },
            { id: `local-a-${at}`, role: 'assistant', content: '', at, status: 'thinking' },
          ],
        },
      });
    }
    try {
      const res = await api.chatAssistant(content, activeRoomId);
      onView(res);
      if (res.openRoomId) onOpenRoom(res.openRoomId);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err));
      onView(await api.getAssistant());
      setInput(content);
    } finally {
      onBusy(false);
    }
  };

  const usable = providers.filter((p) => !p.offline);

  const decide = async (turn: AssistantTurn, index: number, decision: 'run' | 'cancel') => {
    const key = `${turn.id}-${index}`;
    setDeciding(key);
    try {
      const res = await api.decideAssistantAction(turn.id, index, decision, activeRoomId);
      onView(res);
      if (res.openRoomId) onOpenRoom(res.openRoomId);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err));
    } finally {
      setDeciding('');
    }
  };

  const renderAction = (turn: AssistantTurn, a: AssistantAction, i: number) => (
    <div key={i} className={`rinne-action is-${a.status}`}>
      <div className="rinne-action-head">
        {ACTION_ICON[a.type]}
        <span>{a.summary}</span>
      </div>
      {a.type === 'send' && a.content && (
        <details className="rinne-action-body" open={a.status === 'proposed'}>
          <summary>{tr('要发的话', 'Message')}</summary>
          <p>{a.content}</p>
        </details>
      )}
      {a.status === 'proposed' ? (
        <div className="rinne-action-btns">
          <button type="button" className="is-primary" disabled={deciding === `${turn.id}-${i}`} onClick={() => void decide(turn, i, 'run')}>
            {a.type === 'send' ? tr('发出去', 'Send') : a.type === 'stop' ? tr('停下', 'Stop') : tr('设好', 'Set')}
          </button>
          <button type="button" disabled={deciding === `${turn.id}-${i}`} onClick={() => void decide(turn, i, 'cancel')}>
            {tr('不用了', 'No')}
          </button>
        </div>
      ) : (
        <div className="rinne-action-result">
          {a.status === 'done' ? '✓ ' : a.status === 'failed' ? '✗ ' : ''}
          {a.result}
          {a.status === 'done' && a.openRoomId && a.type === 'send' && (
            <button type="button" onClick={() => onOpenRoom(a.openRoomId!)}>
              {tr('去看看', 'Open')}
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <aside className="rinne-chat" role="dialog" aria-label={tr('和环音聊天', 'Chat with RINNE')}>
      <header className="rinne-chat-head">
        <img className="rinne-chat-avatar" src="./mascot/rinne-avatar.png" alt="" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
        <div className="rinne-chat-title">
          <strong>{tr('环音', 'RINNE')}</strong>
          <span>
            {view?.provider
              ? tr(`通过 ${view.provider.name} 说话`, `Talking through ${view.provider.name}`)
              : tr('还没有可用的模型', 'No model available yet')}
          </span>
        </div>
        <button
          type="button"
          className={`rinne-chat-icon ${showSettings ? 'active' : ''}`}
          title={tr('设置：用哪个模型、回来时汇报、她记得的事', 'Settings: model, briefing, memories')}
          onClick={() => setShowSettings((v) => !v)}
        >
          <Settings2 size={15} />
        </button>
        <button type="button" className="rinne-chat-icon" title={tr('关闭', 'Close')} onClick={onClose}>
          <X size={15} />
        </button>
      </header>

      {showSettings && view && (
        <section className="rinne-chat-settings">
          <label className="rinne-set-row">
            <span>{tr('用哪个模型和你说话', 'Model she talks through')}</span>
            <select
              value={view.state.providerId || ''}
              onChange={async (e) => onView(await api.saveAssistantSettings({ providerId: e.target.value || null }))}
            >
              <option value="">{tr(`自动（现在是 ${view.provider?.name || '无'}）`, `Auto (now ${view.provider?.name || 'none'})`)}</option>
              {usable.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.shortName}
                </option>
              ))}
            </select>
          </label>
          <p className="rinne-set-hint">
            {tr('每次和她说话会调用一次这个模型，算在它的额度里。', 'Each message calls this model once and counts toward its quota.')}
          </p>
          <label className="rinne-set-row is-check">
            <input
              type="checkbox"
              checked={view.state.briefing}
              onChange={async (e) => onView(await api.saveAssistantSettings({ briefing: e.target.checked }))}
            />
            <span>{tr('离开一会儿回来时，告诉我错过了什么（本地统计，不调用模型、不花额度）', 'When I come back, tell me what I missed (counted locally, no model call)')}</span>
          </label>
          <div className="rinne-set-mem">
            <div className="rinne-set-mem-head">
              <Brain size={13} />
              <span>{tr(`她记得的事（${view.state.memories.length}）`, `What she remembers (${view.state.memories.length})`)}</span>
            </div>
            {view.state.memories.length === 0 && (
              <p className="rinne-set-hint">{tr('对她说"记住……""以后……"，她就会记下来。也可以在下面直接加。', 'Tell her "remember…" and she will. You can also add one below.')}</p>
            )}
            <ul>
              {view.state.memories.map((m) => (
                <li key={m.id}>
                  <span>{m.text}</span>
                  <button
                    type="button"
                    title={tr('忘掉这条', 'Forget this')}
                    onClick={async () => onView(await api.deleteAssistantMemory(m.id))}
                  >
                    <Trash2 size={12} />
                  </button>
                </li>
              ))}
            </ul>
            <form
              className="rinne-set-mem-add"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!memoryDraft.trim()) return;
                onView(await api.addAssistantMemory(memoryDraft));
                setMemoryDraft('');
              }}
            >
              <input value={memoryDraft} onChange={(e) => setMemoryDraft(e.target.value)} placeholder={tr('让她记住一件事…', 'Something to remember…')} />
              <button type="submit" disabled={!memoryDraft.trim()}>
                {tr('记住', 'Add')}
              </button>
            </form>
          </div>
          {(view.state.watches.length > 0 || view.state.schedules.length > 0) && (
            <div className="rinne-set-mem">
              <div className="rinne-set-mem-head">
                <BellRing size={13} />
                <span>{tr('她在盯的房间和定时任务', 'Watches and daily tasks')}</span>
              </div>
              <ul>
                {view.state.watches.map((w) => (
                  <li key={w.id}>
                    <span>
                      {tr('盯着', 'Watching')}「{w.roomTitle}」· {{ error: tr('出错', 'errors'), done: tr('做完', 'done'), approval: tr('等拍板', 'approval'), any: tr('有情况', 'anything') }[w.watchFor]}
                    </span>
                    <button type="button" title={tr('不盯了', 'Stop watching')} onClick={async () => onView(await api.removeAssistantWatch(w.id))}>
                      <Trash2 size={12} />
                    </button>
                  </li>
                ))}
                {view.state.schedules.map((x) => (
                  <li key={x.id}>
                    <span>
                      {tr(`每天 ${x.time}`, `Daily ${x.time}`)}：{x.task}
                    </span>
                    <button type="button" title={tr('取消这个定时任务', 'Remove this daily task')} onClick={async () => onView(await api.removeAssistantSchedule(x.id))}>
                      <Trash2 size={12} />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="rinne-set-hint">{tr('盯房间不调用模型；定时任务每次到点会调用一次模型。', 'Watching is free; each daily task calls the model once.')}</p>
            </div>
          )}
          <button
            type="button"
            className="rinne-set-clear"
            disabled={turns.length === 0 || busy}
            onClick={async () => {
              if (!window.confirm(tr('清空和环音的聊天记录？她记得的事不受影响。', 'Clear the chat with RINNE? Her memories stay.'))) return;
              onView(await api.clearAssistantChat());
            }}
          >
            <Eraser size={12} /> {tr('清空聊天记录', 'Clear chat')}
          </button>
        </section>
      )}

      <div className="rinne-chat-list" ref={listRef}>
        {briefing.length > 0 && (
          <div className="rinne-brief">
            <div className="rinne-brief-head">
              <strong>{tr('你不在的时候', 'While you were away')}</strong>
              <button type="button" onClick={onDismissBriefing}>
                {tr('知道了', 'Got it')}
              </button>
            </div>
            <ul>
              {briefing.map((item, i) => (
                <li key={`${item.roomId}-${i}`} className={`is-${item.level}`}>
                  <button type="button" onClick={() => onOpenRoom(item.roomId)} title={tr('打开这个房间', 'Open this room')}>
                    「{item.roomTitle}」
                  </button>
                  {item.text}
                </li>
              ))}
            </ul>
          </div>
        )}
        {turns.length === 0 && briefing.length === 0 && (
          <div className="rinne-chat-empty">
            <p>{tr('我是环音，这里的常驻助理。所有房间的情况我都看得到，想知道什么直接问我。', "I'm RINNE. I can see every room — just ask.")}</p>
            <div className="rinne-chat-quick">
              {QUICK_ASKS.map((q) => (
                <button key={q} type="button" disabled={busy || !view?.provider} onClick={() => void send(q)}>
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((t) => (
          <div key={t.id} className={`rinne-turn is-${t.role} is-${t.status} ${t.kind ? `is-${t.kind}` : ''}`}>
            {t.kind && (
              <div className="rinne-turn-tag">
                {t.kind === 'notice' ? <BellRing size={11} /> : <Clock size={11} />}
                {t.kind === 'notice' ? tr('提醒', 'Notice') : tr('定时任务', 'Daily task')}
                <time>{new Date(t.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
              </div>
            )}
            {t.status === 'thinking' ? (
              <span className="rinne-typing" aria-label={tr('环音在想', 'RINNE is thinking')}>
                <i />
                <i />
                <i />
              </span>
            ) : t.role === 'assistant' ? (
              <MarkdownView content={t.content} />
            ) : (
              <p>{t.content}</p>
            )}
            {t.remembered?.map((r) => (
              <div key={r} className="rinne-turn-note">
                <Brain size={11} /> {tr('已记住：', 'Remembered: ')}
                {r}
              </div>
            ))}
            {t.actions?.map((a, i) => renderAction(t, a, i))}
            {t.forgotten?.map((r) => (
              <div key={r} className="rinne-turn-note">
                <Trash2 size={11} /> {tr('已忘掉：', 'Forgot: ')}
                {r}
              </div>
            ))}
          </div>
        ))}
      </div>

      <form
        className="rinne-chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={input}
          placeholder={view?.provider ? tr('和环音说点什么…（Enter 发送）', 'Say something… (Enter to send)') : tr('先在「成员」里添加一个模型', 'Add a model member first')}
          disabled={!view?.provider}
          onChange={(e) => {
            setInput(e.target.value);
            onTyping(Boolean(e.target.value.trim()));
          }}
          onBlur={() => onTyping(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input);
            }
          }}
        />
        {busy ? (
          <button type="button" className="rinne-chat-send" title={tr('让她停下', 'Stop')} onClick={() => void api.stopAssistant()}>
            <Square size={14} />
          </button>
        ) : (
          <button type="submit" className="rinne-chat-send" disabled={!input.trim() || !view?.provider} title={tr('发送', 'Send')}>
            <Send size={14} />
          </button>
        )}
      </form>
    </aside>
  );
};
