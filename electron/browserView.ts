// The shared browser panel: a WebContentsView laid over the panel area the page reserves for it.
// The page tells us where that area is (browser:bounds); members drive the view through the driver below
// (registered with server/sharedBrowser.ts); the user drives it through the panel's toolbar.
import { BrowserWindow, ipcMain, WebContentsView } from 'electron';
import type { BrowserDriver, BrowserSnapshot } from '../server/sharedBrowser.js';
import { normalizeUrl, registerBrowserDriver } from '../server/sharedBrowser.js';

let view: WebContentsView | null = null;
let win: BrowserWindow | null = null;

function sendState(): void {
  if (!view || !win || win.isDestroyed()) return;
  const wc = view.webContents;
  win.webContents.send('browser:state', {
    url: wc.getURL(),
    title: wc.getTitle(),
    loading: wc.isLoading(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
  });
}

function ensureView(): WebContentsView {
  if (view) return view;
  if (!win) throw new Error('桌面窗口还没准备好');
  view = new WebContentsView({
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, partition: 'persist:shared-browser' },
  });
  view.setBackgroundColor('#ffffff');
  view.setVisible(false);
  win.contentView.addChildView(view);
  const wc = view.webContents;
  // pop-ups open in the same panel
  wc.setWindowOpenHandler(({ url }) => {
    void wc.loadURL(url);
    return { action: 'deny' };
  });
  for (const ev of ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading', 'page-title-updated'] as const) {
    wc.on(ev as 'did-stop-loading', sendState);
  }
  return view;
}

/** Resolve once the page stops loading (or after a while, so a slow page never hangs a member). */
function settle(ms = 15000): Promise<void> {
  const wc = ensureView().webContents;
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      wc.off('did-stop-loading', done);
      setTimeout(resolve, 150);
    };
    const t = setTimeout(done, ms);
    if (!wc.isLoading()) setTimeout(() => (wc.isLoading() ? wc.once('did-stop-loading', done) : done()), 250);
    else wc.once('did-stop-loading', done);
  });
}

// Runs in the page: number every visible thing that can be clicked or typed into.
const SNAPSHOT_JS = `(() => {
  document.querySelectorAll('[data-rinne-ref]').forEach((el) => el.removeAttribute('data-rinne-ref'));
  const sel = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=menuitem],[role=option],[contenteditable=true],[onclick]';
  const out = [];
  let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    if (r.width < 2 || r.height < 2 || st.visibility === 'hidden' || st.display === 'none') continue;
    if (n >= 150) break;
    const ref = 'e' + (++n);
    el.setAttribute('data-rinne-ref', ref);
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || (tag === 'input' ? 'input:' + (el.type || 'text') : tag === 'a' ? 'link' : tag);
    const name = (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.value || el.title || el.name || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
    out.push({ ref, role, name });
  }
  const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 4000);
  return { url: location.href, title: document.title, text, elements: out };
})()`;

/** Scroll the element into view, flash an outline so the user sees it, return its centre and label. */
const locateJs = (ref: string) => `(() => {
  const el = document.querySelector('[data-rinne-ref="${ref.replace(/[^\w-]/g, '')}"]');
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const prev = el.style.outline;
  el.style.outline = '3px solid #f2dc5d';
  setTimeout(() => { el.style.outline = prev; }, 900);
  const tag = el.tagName.toLowerCase();
  const label = (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), what: tag + (label ? ' "' + label + '"' : '') };
})()`;

async function locate(ref: string): Promise<{ x: number; y: number; what: string }> {
  const wc = ensureView().webContents;
  const hit = await pageJs<{ x: number; y: number; what: string } | null>(locateJs(ref));
  if (!hit) throw new Error(`页面上找不到 ${ref}，页面可能变了，请先 browser_snapshot`);
  await new Promise((r) => setTimeout(r, 120));
  return hit;
}

function clickAt(x: number, y: number): void {
  const wc = ensureView().webContents;
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
}

function pressKey(key: string): void {
  const wc = ensureView().webContents;
  wc.sendInputEvent({ type: 'keyDown', keyCode: key });
  if (key.length === 1 || key === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: key === 'Enter' ? '\r' : key });
  wc.sendInputEvent({ type: 'keyUp', keyCode: key });
}

/**
 * Is the page on screen? A minimized or covered window does not process synthetic mouse and key events
 * (and cannot be captured), so actions then happen inside the page instead.
 */
async function onScreen(): Promise<boolean> {
  if (!win || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return false;
  try {
    return (await pageJs<string>('document.visibilityState', 3000)) === 'visible';
  } catch {
    return false;
  }
}

const refSel = (ref: string) => `[data-rinne-ref="${ref.replace(/[^\w-]/g, '')}"]`;

/** Click inside the page: the pointer / mouse sequence frameworks listen for, then the element's own click. */
const domClickJs = (ref: string) => `(() => {
  const el = document.querySelector('${refSel(ref)}');
  if (!el) return false;
  const r = el.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
  if (el.focus) el.focus({ preventScroll: true });
  for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
    el.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, { ...at, pointerType: 'mouse', isPrimary: true }) : new MouseEvent(t, at));
  }
  el.click();
  return true;
})()`;

/** Type inside the page: set the value the way frameworks notice (input + change events). */
const domTypeJs = (ref: string, text: string, submit: boolean) => `(() => {
  const el = document.querySelector('${refSel(ref)}');
  if (!el) return false;
  const text = ${JSON.stringify(text)};
  el.focus();
  if (el.isContentEditable) {
    document.execCommand('selectAll', false);
    document.execCommand('insertText', false, text);
  } else {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, text);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (${submit ? 'true' : 'false'}) {
    const k = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    const go = el.dispatchEvent(new KeyboardEvent('keydown', k));
    el.dispatchEvent(new KeyboardEvent('keypress', k));
    el.dispatchEvent(new KeyboardEvent('keyup', k));
    if (go && el.form) el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
  }
  return true;
})()`;

/** A key inside the page, on whatever has focus. */
const domKeyJs = (key: string) => `(() => {
  const t = document.activeElement || document.body;
  const k = { key: ${JSON.stringify(key)}, code: ${JSON.stringify(key)}, bubbles: true, cancelable: true };
  t.dispatchEvent(new KeyboardEvent('keydown', k));
  t.dispatchEvent(new KeyboardEvent('keyup', k));
  return true;
})()`;

/** Run a script in the page, giving up after a while (a page that never loaded never answers). */
function pageJs<T>(code: string, ms = 10000): Promise<T> {
  const wc = ensureView().webContents;
  if (!wc.getURL()) return Promise.reject(new Error('还没有打开任何网页，先用 browser_open（chatroom browser open <网址>）'));
  return Promise.race([
    wc.executeJavaScript(code) as Promise<T>,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('页面没有响应，可能还在加载或卡住了，稍后再试')), ms)),
  ]);
}

const driver: BrowserDriver = {
  async open(url) {
    const wc = ensureView().webContents;
    await wc.loadURL(url).catch(() => undefined); // a failed load still shows an error page
    await settle();
  },
  async snapshot() {
    await settle(5000);
    return pageJs<BrowserSnapshot>(SNAPSHOT_JS);
  },
  async click(ref) {
    const hit = await locate(ref);
    if (await onScreen()) clickAt(hit.x, hit.y);
    else await pageJs(domClickJs(ref));
    await new Promise((r) => setTimeout(r, 350));
    await settle(8000);
    return hit.what;
  },
  async type(ref, text, submit) {
    const hit = await locate(ref);
    if (!(await onScreen())) {
      await pageJs(domTypeJs(ref, text, submit));
      await new Promise((r) => setTimeout(r, submit ? 350 : 150));
      if (submit) await settle(8000);
      return hit.what;
    }
    clickAt(hit.x, hit.y);
    const wc = ensureView().webContents;
    // replace what is there
    await pageJs(
      `(() => { const el = document.querySelector('[data-rinne-ref="${ref.replace(/[^\w-]/g, '')}"]'); if (el) { el.focus(); if (el.select) el.select(); } })()`,
    );
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' });
    await wc.insertText(text);
    if (submit) {
      pressKey('Enter');
      await new Promise((r) => setTimeout(r, 350));
      await settle(8000);
    } else {
      // let the page re-render, so a screenshot right after shows the text
      await new Promise((r) => setTimeout(r, 300));
    }
    return hit.what;
  },
  async press(key) {
    if (await onScreen()) pressKey(key);
    else await pageJs(domKeyJs(key));
    await new Promise((r) => setTimeout(r, 250));
  },
  async scroll(dy) {
    await pageJs(`window.scrollBy(0, ${Math.round(dy)})`);
  },
  async back() {
    const wc = ensureView().webContents;
    if (wc.navigationHistory.canGoBack()) {
      wc.navigationHistory.goBack();
      await settle(8000);
    }
  },
  async screenshot() {
    const wc = ensureView().webContents;
    const toPng = (img: Electron.NativeImage) => {
      const size = img.getSize();
      return (size.width > 1280 ? img.resize({ width: 1280 }) : img).toPNG();
    };
    if (await onScreen()) {
      const img = await wc.capturePage().catch(() => null);
      if (img && !img.isEmpty()) return toPng(img);
    }
    // Minimized or covered: Chromium stops painting, and any picture it still has is out of date.
    // Capturing with stayHidden / stayAwake makes it render a fresh frame for the capture.
    for (let attempt = 0; attempt < 2; attempt++) {
      const img = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true }).catch(() => null);
      if (img && !img.isEmpty()) return toPng(img);
      await new Promise((r) => setTimeout(r, 400));
    }
    // never hand back an old picture as if it were the current page
    throw new Error('桌面版窗口被最小化或遮挡，截不到当前画面。请让用户把窗口切到前台后再截。页面内容可以先用 browser_snapshot 读取。');
  },
  state() {
    const wc = ensureView().webContents;
    return { url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading() };
  },
  reveal() {
    if (win && !win.isDestroyed()) win.webContents.send('browser:reveal');
  },
};

/** Called once the main window exists. */
export function setupSharedBrowser(mainWindow: BrowserWindow): void {
  win = mainWindow;
  registerBrowserDriver(driver);

  // where the panel's page area is; hidden while the panel is closed or covered by a dialog
  ipcMain.on('browser:bounds', (_e, b: { x: number; y: number; width: number; height: number; visible: boolean }) => {
    const v = ensureView();
    if (!b.visible || b.width < 10 || b.height < 10) {
      v.setVisible(false);
      return;
    }
    v.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
    v.setVisible(true);
  });
  ipcMain.handle('browser:navigate', async (_e, url: string) => {
    const u = normalizeUrl(String(url || ''));
    if (!u) return;
    await ensureView().webContents.loadURL(u).catch(() => undefined);
  });
  ipcMain.handle('browser:back', () => ensureView().webContents.navigationHistory.goBack());
  ipcMain.handle('browser:forward', () => ensureView().webContents.navigationHistory.goForward());
  ipcMain.handle('browser:reload', () => ensureView().webContents.reload());
  ipcMain.handle('browser:state', () => {
    sendState();
    return true;
  });

  mainWindow.on('closed', () => {
    registerBrowserDriver(null);
    view = null;
    win = null;
  });
}
