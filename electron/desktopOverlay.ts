// Electron fullscreen transparent click-through Skydive annotation overlay + global emergency stop hotkey.
// Renders animated target highlight boxes, step badges, and a minimal status pill directly on the OS screen
// without ever stealing keyboard focus or intercepting mouse clicks.
import { app, BrowserWindow, desktopCapturer, globalShortcut, screen } from 'electron';
import {
  emergencyStopDesktop,
  registerDesktopOverlay,
  registerNativeScreenCapture,
  type DesktopAnnotation,
} from '../server/desktopPilot.js';

const OVERLAY_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Rinne Skydive Overlay</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    background: transparent;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Microsoft YaHei UI", sans-serif;
    user-select: none;
    pointer-events: none;
  }
  #hud {
    position: fixed;
    top: 14px;
    left: 50%;
    transform: translateX(-50%);
    display: none;
    align-items: center;
    gap: 8px;
    padding: 7px 14px;
    border-radius: 999px;
    background: rgba(16, 16, 20, 0.78);
    color: #f5f5f7;
    font-size: 12.5px;
    font-weight: 550;
    letter-spacing: -0.01em;
    border: 1px solid rgba(255, 255, 255, 0.24);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.28);
    backdrop-filter: blur(12px) saturate(180%);
  }
  #hud.show { display: inline-flex; }
  .hud-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #30d158;
    box-shadow: 0 0 10px #30d158;
    animation: pulse 1.6s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { transform: scale(1); opacity: 1; }
    50% { transform: scale(1.28); opacity: 0.65; }
  }
  @keyframes ring {
    0% { transform: scale(0.96); opacity: 0.9; }
    70% { transform: scale(1.06); opacity: 0.35; }
    100% { transform: scale(0.96); opacity: 0.9; }
  }
  @keyframes popIn {
    from { opacity: 0; transform: scale(0.92); }
    to { opacity: 1; transform: scale(1); }
  }
  .ann-box {
    position: fixed;
    border-radius: 12px;
    border: 2.5px solid #0a84ff;
    background: rgba(10, 132, 255, 0.12);
    box-shadow:
      0 0 0 1px rgba(255, 255, 255, 0.7),
      0 0 24px rgba(10, 132, 255, 0.42),
      inset 0 0 12px rgba(10, 132, 255, 0.16);
    animation: popIn 0.22s cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  .ann-box::after {
    content: '';
    position: absolute;
    inset: -6px;
    border-radius: 16px;
    border: 1.5px solid rgba(10, 132, 255, 0.55);
    animation: ring 1.8s ease-in-out infinite;
  }
  .ann-box.kind-pending {
    border-color: #ff9f0a;
    background: rgba(255, 159, 10, 0.14);
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.7), 0 0 26px rgba(255, 159, 10, 0.48);
  }
  .ann-box.kind-pending::after { border-color: rgba(255, 159, 10, 0.62); }
  .ann-box.kind-action {
    border-color: #30d158;
    background: rgba(48, 209, 88, 0.14);
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.7), 0 0 24px rgba(48, 209, 88, 0.45);
  }
  .ann-box.kind-action::after { border-color: rgba(48, 209, 88, 0.6); }
  .ann-tag {
    position: absolute;
    left: 0;
    top: -34px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    white-space: nowrap;
    max-width: 340px;
    overflow: hidden;
    text-overflow: ellipsis;
    background: rgba(16, 16, 20, 0.86);
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
    border: 1px solid rgba(255, 255, 255, 0.25);
    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.34);
  }
  .ann-step {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #0a84ff;
    color: #fff;
    font-size: 11px;
    font-weight: 700;
  }
  .ann-box.kind-pending .ann-step { background: #ff9f0a; color: #111; }
  .ann-box.kind-action .ann-step { background: #30d158; color: #111; }
</style>
</head>
<body>
  <div id="hud"><span class="hud-dot"></span><span id="hud-text"></span></div>
  <div id="layer"></div>
  <script>
    window.__renderSkydive = function(items, hudText) {
      const hud = document.getElementById('hud');
      const hudTextEl = document.getElementById('hud-text');
      const layer = document.getElementById('layer');
      if (hudText && items.length > 0) {
        hudTextEl.textContent = hudText;
        hud.classList.add('show');
      } else {
        hud.classList.remove('show');
      }
      layer.innerHTML = '';
      for (const item of items) {
        const box = document.createElement('div');
        box.className = 'ann-box kind-' + (item.kind || 'guide');
        box.style.left = Math.round(item.x) + 'px';
        box.style.top = Math.round(item.y) + 'px';
        box.style.width = Math.round(item.width) + 'px';
        box.style.height = Math.round(item.height) + 'px';

        const tag = document.createElement('div');
        tag.className = 'ann-tag';
        if (item.y < 42) {
          tag.style.top = 'auto';
          tag.style.bottom = '-34px';
        }
        if (typeof item.step === 'number') {
          const badge = document.createElement('span');
          badge.className = 'ann-step';
          badge.textContent = String(item.step);
          tag.appendChild(badge);
        }
        const txt = document.createElement('span');
        txt.textContent = item.label || '';
        tag.appendChild(txt);
        box.appendChild(tag);
        layer.appendChild(box);
      }
    };
  </script>
</body>
</html>`;

export function setupDesktopOverlay(): () => void {
  let overlayWin: BrowserWindow | null = null;
  let ready = false;
  let pendingRender: { items: DesktopAnnotation[]; hudText: string } | null = null;

  const ensureWindow = (): BrowserWindow => {
    if (overlayWin && !overlayWin.isDestroyed()) return overlayWin;
    const display = screen.getPrimaryDisplay();
    const { x, y, width, height } = display.bounds;
    ready = false;
    overlayWin = new BrowserWindow({
      x,
      y,
      width,
      height,
      title: 'Rinne Skydive Overlay',
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      hasShadow: false,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
    overlayWin.setAlwaysOnTop(true, 'screen-saver');
    overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

    overlayWin.webContents.once('did-finish-load', () => {
      ready = true;
      if (pendingRender) {
        const next = pendingRender;
        pendingRender = null;
        renderNow(next.items, next.hudText);
      }
    });

    void overlayWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_HTML)}`);
    return overlayWin;
  };

  const renderNow = (items: DesktopAnnotation[], hudText: string): void => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    const display = screen.getPrimaryDisplay();
    const scale = display.scaleFactor || 1;
    const { x, y, width, height } = display.bounds;
    overlayWin.setBounds({ x, y, width, height });

    // Convert physical screen pixels (from DPI-aware Win32 APIs) into DIP pixels for Electron window
    const mapped = items.map((a) => ({
      ...a,
      x: a.x / scale - x,
      y: a.y / scale - y,
      width: a.width / scale,
      height: a.height / scale,
    }));

    void overlayWin.webContents.executeJavaScript(
      `window.__renderSkydive && window.__renderSkydive(${JSON.stringify(mapped)}, ${JSON.stringify(hudText)});`,
      true,
    );

    if (mapped.length > 0) {
      if (!overlayWin.isVisible()) overlayWin.showInactive();
    } else if (overlayWin.isVisible()) {
      overlayWin.hide();
    }
  };

  registerDesktopOverlay({
    syncAnnotations(items, hudText) {
      if (items.length === 0) {
        if (overlayWin && !overlayWin.isDestroyed()) {
          renderNow([], '');
        }
        return;
      }
      ensureWindow();
      if (!ready) {
        pendingRender = { items, hudText };
        return;
      }
      renderNow(items, hudText);
    },
    clear() {
      pendingRender = null;
      if (overlayWin && !overlayWin.isDestroyed()) {
        if (ready) renderNow([], '');
        if (overlayWin.isVisible()) overlayWin.hide();
      }
    },
  });

  // Register native Electron C++ screen capture (30ms, zero PowerShell, zero Defender false positives)
  registerNativeScreenCapture({
    async captureCompactFrame(maxWidth = 1280, quality = 72) {
      const display = screen.getPrimaryDisplay();
      const scale = display.scaleFactor || 1;
      const screenWidth = Math.round(display.size.width * scale);
      const screenHeight = Math.round(display.size.height * scale);
      const frameWidth = Math.min(screenWidth, Math.max(640, Math.round(maxWidth)));
      const frameHeight = Math.round(screenHeight * (frameWidth / Math.max(1, screenWidth)));
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: frameWidth, height: frameHeight },
      });
      const primary = sources[0];
      if (!primary || primary.thumbnail.isEmpty()) {
        throw new Error('未能获取到桌面画面');
      }
      const jpeg = primary.thumbnail.toJPEG(Math.max(40, Math.min(92, Math.round(quality))));
      const size = primary.thumbnail.getSize();
      const dipCursor = screen.getCursorScreenPoint();
      return {
        imageBase64: jpeg.toString('base64'),
        imageMime: 'image/jpeg',
        frameWidth: size.width,
        frameHeight: size.height,
        screenWidth,
        screenHeight,
        cursor: { x: Math.round(dipCursor.x * scale), y: Math.round(dipCursor.y * scale) },
      };
    },
  });

  // Global emergency stop shortcut works even when another app is focused!
  try {
    globalShortcut.register('CommandOrControl+Shift+Space', () => {
      emergencyStopDesktop('全局快捷键 Ctrl+Shift+Space 触发急停接管');
    });
  } catch {
    // ignore if hotkey already claimed by OS
  }

  const cleanup = () => {
    registerNativeScreenCapture(null);
    registerDesktopOverlay(null);
    try {
      globalShortcut.unregister('CommandOrControl+Shift+Space');
    } catch {
      // ignore
    }
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.destroy();
      overlayWin = null;
    }
  };

  app.once('will-quit', cleanup);
  return cleanup;
}
