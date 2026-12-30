// Electron Global Skydive Floating Voice Command Bar (Alt + Space).
// Summons a sleek frameless transparent Apple Liquid Glass pill near the bottom-center
// of the primary screen from any app, automatically begins voice capture, and dispatches
// voice commands straight to Desktop Pilot & active chatroom members.
import { app, BrowserWindow, globalShortcut, ipcMain, screen, session } from 'electron';
import path from 'node:path';

export function setupSkydiveVoiceBar(port: number): () => void {
  let barWin: BrowserWindow | null = null;
  let loaded = false;

  // Ensure local Electron windows (main app + floating voice bar) can access the microphone seamlessly
  try {
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      const url = webContents.getURL() || '';
      const isLocal = url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost');
      if (isLocal && permission === 'media') {
        callback(true);
        return;
      }
      callback(false);
    });
  } catch {
    // ignore if handler already set
  }

  const positionBar = (win: BrowserWindow, customHeight?: number) => {
    const display = screen.getPrimaryDisplay();
    const { x, y, width, height } = display.workArea;
    const barW = 660;
    const barH = Math.max(110, Math.min(440, Math.round(customHeight || 122)));
    const left = Math.round(x + (width - barW) / 2);
    const top = Math.round(y + height - barH - 26);
    win.setBounds({ x: left, y: top, width: barW, height: barH });
  };

  const ensureBar = (): BrowserWindow => {
    if (barWin && !barWin.isDestroyed()) return barWin;
    loaded = false;
    const win = new BrowserWindow({
      width: 660,
      height: 148,
      title: 'Rinne Skydive Voice Bar',
      transparent: true,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.setAlwaysOnTop(true, 'floating');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    positionBar(win);

    win.webContents.once('did-finish-load', () => {
      loaded = true;
      win.webContents.send('skydive:summon');
    });

    win.on('closed', () => {
      barWin = null;
      loaded = false;
    });

    const devUrl = process.env.ELECTRON_DEV_URL;
    const targetUrl = devUrl
      ? `${devUrl.replace(/\/$/, '')}/?skydiveBar=1`
      : `http://127.0.0.1:${port}/?skydiveBar=1`;
    void win.loadURL(targetUrl);
    barWin = win;
    return win;
  };

  const toggleBar = (forceShow = false) => {
    const win = ensureBar();
    if (!forceShow && win.isVisible()) {
      win.hide();
      return;
    }
    positionBar(win);
    win.show();
    win.focus();
    if (loaded) {
      win.webContents.send('skydive:summon');
    }
  };

  const hideBar = () => {
    if (barWin && !barWin.isDestroyed() && barWin.isVisible()) {
      barWin.hide();
    }
  };

  ipcMain.handle('skydive:toggle-bar', () => {
    toggleBar(true);
    return true;
  });

  ipcMain.handle('skydive:hide-bar', () => {
    hideBar();
    return true;
  });

  ipcMain.handle('skydive:resize-bar', (_evt, height: number) => {
    if (barWin && !barWin.isDestroyed()) {
      positionBar(barWin, height);
    }
    return true;
  });

  try {
    globalShortcut.register('Alt+Space', () => {
      toggleBar(false);
    });
  } catch {
    // ignore if claimed by OS / PowerToys
  }

  const cleanup = () => {
    try {
      globalShortcut.unregister('Alt+Space');
    } catch {}
    ipcMain.removeHandler('skydive:toggle-bar');
    ipcMain.removeHandler('skydive:hide-bar');
    ipcMain.removeHandler('skydive:resize-bar');
    if (barWin && !barWin.isDestroyed()) {
      barWin.destroy();
      barWin = null;
    }
  };

  app.once('will-quit', cleanup);
  return cleanup;
}
