import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Hand, Loader2, Play, RotateCw, X } from 'lucide-react';
import type { SharedBrowserState } from '../desktop';
import { useI18n } from '../i18n';

interface Activity {
  actor: string;
  action: string;
  at: string;
}

/**
 * The shared browser: the page is a native view the desktop app lays over `.sb-page`; this component
 * draws the toolbar, tells the app where the page area is, and shows who is acting on it.
 */
export const SharedBrowserPanel: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { tr } = useI18n();
  const api = window.desktopApi?.browser;
  const pageRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<SharedBrowserState>({ url: '', title: '', loading: false, canGoBack: false, canGoForward: false });
  const [address, setAddress] = useState('');
  const [editing, setEditing] = useState(false);
  const [paused, setPaused] = useState(false);
  const [activity, setActivity] = useState<Activity | null>(null);

  // tell the app where the page goes; hide it while a dialog covers the screen. At most once a frame,
  // and only when something changed (the chat re-renders a lot while members work)
  const last = useRef('');
  const frame = useRef(0);
  const sync = useCallback(() => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const el = pageRef.current;
      if (!api || !el) return;
      const r = el.getBoundingClientRect();
      const covered = Boolean(document.querySelector('.modal-backdrop'));
      const b = { x: r.left, y: r.top, width: r.width, height: r.height, visible: !covered };
      const key = JSON.stringify(b);
      if (key === last.current) return;
      last.current = key;
      api.setBounds(b);
      // RINNE's chat window keeps clear of the page view (the view is drawn above the app)
      document.documentElement.style.setProperty('--sb-width', `${Math.round(window.innerWidth - r.left)}px`);
    });
  }, [api]);

  useLayoutEffect(() => {
    sync();
    const el = pageRef.current;
    const ro = new ResizeObserver(sync);
    if (el) ro.observe(el);
    const mo = new MutationObserver(sync);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', sync);
    document.body.classList.add('has-shared-browser');
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('resize', sync);
      document.body.classList.remove('has-shared-browser');
      document.documentElement.style.removeProperty('--sb-width');
      if (frame.current) cancelAnimationFrame(frame.current);
      last.current = '';
      api?.setBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
    };
  }, [api, sync]);

  useEffect(() => {
    if (!api) return;
    const off = api.onState((s) => {
      setState(s);
      if (!editing) setAddress(s.url);
    });
    void api.requestState();
    return off;
  }, [api, editing]);

  // members' actions and the pause switch, from the server
  useEffect(() => {
    void fetch('/api/browser/status')
      .then((r) => r.json())
      .then((s: { paused: boolean }) => setPaused(s.paused))
      .catch(() => undefined);
    const es = new EventSource('/api/browser/stream');
    let clear: ReturnType<typeof setTimeout> | undefined;
    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data) as { activity?: Activity; paused?: boolean };
        if (typeof data.paused === 'boolean') setPaused(data.paused);
        if (data.activity) {
          setActivity(data.activity);
          if (clear) clearTimeout(clear);
          clear = setTimeout(() => setActivity(null), 6000);
        }
      } catch {
        // ignore
      }
    };
    return () => {
      es.close();
      if (clear) clearTimeout(clear);
    };
  }, []);

  const togglePause = async () => {
    const r = await fetch('/api/browser/pause', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paused: !paused }),
    });
    const s = (await r.json()) as { paused: boolean };
    setPaused(s.paused);
  };

  if (!api) {
    return (
      <aside className="sb-panel">
        <div className="sb-unavailable">
          {tr('共用浏览器只在桌面版里可用。', 'The shared browser is only available in the desktop app.')}
          <button type="button" onClick={onClose}>
            {tr('关闭', 'Close')}
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="sb-panel" aria-label={tr('共用浏览器', 'Shared browser')}>
      <div className="sb-toolbar">
        <button type="button" className="sb-icon" disabled={!state.canGoBack} title={tr('后退', 'Back')} onClick={() => void api.back()}>
          <ArrowLeft size={15} />
        </button>
        <button type="button" className="sb-icon" disabled={!state.canGoForward} title={tr('前进', 'Forward')} onClick={() => void api.forward()}>
          <ArrowRight size={15} />
        </button>
        <button type="button" className="sb-icon" title={tr('刷新', 'Reload')} onClick={() => void api.reload()}>
          {state.loading ? <Loader2 size={15} className="spin" /> : <RotateCw size={15} />}
        </button>
        <form
          className="sb-address"
          onSubmit={(e) => {
            e.preventDefault();
            setEditing(false);
            void api.navigate(address);
          }}
        >
          <input
            id="shared-browser-address"
            value={address}
            placeholder={tr('输入网址，例如 localhost:5173', 'Enter a URL, e.g. localhost:5173')}
            onFocus={(e) => {
              setEditing(true);
              e.currentTarget.select();
            }}
            onBlur={() => setEditing(false)}
            onChange={(e) => setAddress(e.target.value)}
          />
        </form>
        <button
          type="button"
          className={`sb-take ${paused ? 'is-paused' : ''}`}
          title={
            paused
              ? tr('成员的浏览器操作已暂停，点一下让成员继续', 'Members are paused; click to let them continue')
              : tr('暂停成员的浏览器操作，由你来操作', 'Pause members and take over')
          }
          onClick={() => void togglePause()}
        >
          {paused ? <Play size={13} /> : <Hand size={13} />}
          {paused ? tr('让成员继续', 'Resume members') : tr('我来接手', 'Take over')}
        </button>
        <button type="button" className="sb-icon" title={tr('关闭面板（页面保留）', 'Close panel (page is kept)')} onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      <div className={`sb-status ${paused ? 'is-paused' : activity ? 'is-active' : ''}`}>
        {paused
          ? tr('你在操作：成员的浏览器操作已暂停', 'You are in control: members are paused')
          : activity
            ? tr(`${activity.actor} 正在${activity.action}`, `${activity.actor}: ${activity.action}`)
            : state.title || tr('你和成员看到的是同一个页面。成员会通过「共用浏览器」工具操作它。', 'You and the members see the same page.')}
      </div>
      <div className="sb-page" ref={pageRef}>
        {!state.url && (
          <div className="sb-empty">
            {tr('在上面输入网址打开页面，或者让成员用共用浏览器去打开。', 'Type a URL above, or ask a member to open one.')}
          </div>
        )}
      </div>
    </aside>
  );
};
