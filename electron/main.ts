import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { StartedServer } from '../server/index.js';
import { initializePackagedWorkspace } from '../server/defaultWorkspace.js';
import { startServer } from '../server/index.js';
import { initializeProtectedProviders } from '../server/store.js';
import { setupSharedBrowser } from './browserView.js';
import { setupDesktopOverlay } from './desktopOverlay.js';
import { setupSkydiveVoiceBar } from './skydiveVoiceBar.js';

let mainWindow: BrowserWindow | null = null;
let startedServer: StartedServer | null = null;
let resolvedDataDir = '';

function getAppRoot(): string {
  // Compiled file lives at <appRoot>/dist-server/electron/main.js
  return path.resolve(__dirname, '..', '..');
}

async function bootBackend(): Promise<StartedServer> {
  const appRoot = getAppRoot();
  const distDir = path.join(appRoot, 'dist');
  resolvedDataDir = app.isPackaged
    ? path.join(app.getPath('userData'), 'data')
    : path.join(appRoot, 'data');

  if (app.isPackaged) initializePackagedWorkspace(app.getPath('userData'));
  fs.mkdirSync(resolvedDataDir, { recursive: true });

  // Do not use Electron's potentially weaker Linux fallback as if it were OS-backed.
  // On Windows, the asynchronous safeStorage provider is backed by DPAPI.
  if (process.platform === 'win32') {
    if (!await safeStorage.isAsyncEncryptionAvailable().catch(() => false)) {
      throw new Error('Windows 安全存储不可用，原模型配置未修改。请使用原 Windows 用户账户重试。');
    }
    await initializeProtectedProviders(resolvedDataDir, {
      encrypt: (plaintext) => safeStorage.encryptStringAsync(plaintext),
      decrypt: async (ciphertext) => {
        const result = await safeStorage.decryptStringAsync(ciphertext);
        if (result.shouldReEncrypt) {
          const refreshed = await safeStorage.decryptStringAsync(ciphertext);
          return { plaintext: refreshed.result, rotate: true };
        }
        return { plaintext: result.result };
      },
    });
  }

  // Try 4310 first; if occupied by another local process, bind an ephemeral free port on 127.0.0.1
  try {
    return await startServer({
      port: 4310,
      host: '127.0.0.1',
      distDir,
      dataDir: resolvedDataDir,
    });
  } catch {
    return await startServer({
      port: 0,
      host: '127.0.0.1',
      distDir,
      dataDir: resolvedDataDir,
    });
  }
}

function createWindow(port: number): BrowserWindow {
  const iconPath = path.join(getAppRoot(), 'build', 'icon.png');
  const win = new BrowserWindow({
    width: 1460,
    height: 940,
    minWidth: 1080,
    minHeight: 700,
    title: 'Multi-Agent 本地订阅工作流编排器',
    backgroundColor: '#f5f7fb',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    // shown explicitly once the page is ready (see bringToFront), so it never sits minimized or behind
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setMenuBarVisibility(false);

  // Open external links in default OS browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) {
      return { action: 'allow' };
    }
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  // Allow F12 / Ctrl+Shift+I for troubleshooting
  win.webContents.on('before-input-event', (_event, input) => {
    if (
      input.key === 'F12' ||
      (input.control && input.shift && input.key.toLowerCase() === 'i')
    ) {
      win.webContents.toggleDevTools();
    }
  });

  // Windows can start an app minimized / without focus (launched from another process, a shortcut
  // set to "minimized", focus-stealing rules). Bring the window up as soon as it can paint, and
  // again if the page fails to load, so a launch never looks like "nothing happened".
  win.once('ready-to-show', () => bringToFront(win));
  win.webContents.once('did-fail-load', () => bringToFront(win));
  setTimeout(() => {
    if (!win.isDestroyed() && (!win.isVisible() || win.isMinimized())) bringToFront(win);
  }, 8000);

  const devUrl = process.env.ELECTRON_DEV_URL;
  void win.loadURL(devUrl || `http://127.0.0.1:${port}`);

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
}

function bringToFront(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  // Windows only lets a background process take focus briefly: flash on top, then let it go
  win.setAlwaysOnTop(true);
  win.focus();
  win.setAlwaysOnTop(false);
}

/** A second launch while the first is still starting: remember it and bring the window up once it exists. */
let focusWhenReady = false;

// Development: a separate profile (and so a separate single-instance lock) for a test copy run next to the installed app
if (process.env.RINNE_USER_DATA_DIR) app.setPath('userData', process.env.RINNE_USER_DATA_DIR);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      bringToFront(mainWindow);
    } else {
      focusWhenReady = true;
    }
  });

  ipcMain.handle('desktop:pick-folder', async (_evt, defaultPath?: string) => {
    const res = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: '选择目标本地代码仓库目录',
      defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : undefined,
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('desktop:open-data-dir', async () => {
    if (resolvedDataDir) {
      await shell.openPath(resolvedDataDir);
      return true;
    }
    return false;
  });

  ipcMain.handle('desktop:get-info', () => ({
    isDesktop: true,
    version: app.getVersion(),
    dataDir: resolvedDataDir,
  }));

  app.whenReady().then(async () => {
    try {
      startedServer = await bootBackend();
      mainWindow = createWindow(startedServer.port);
      setupSharedBrowser(mainWindow);
      setupDesktopOverlay();
      setupSkydiveVoiceBar(startedServer.port);
      if (focusWhenReady) {
        const win = mainWindow;
        win.once('ready-to-show', () => bringToFront(win));
      }
    } catch (err) {
      dialog.showErrorBox(
        '启动失败',
        `本地编排引擎未能启动：${err instanceof Error ? err.message : String(err)}`,
      );
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    if (startedServer) {
      void startedServer.close();
      startedServer = null;
    }
  });
}
