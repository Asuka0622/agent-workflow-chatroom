import './helpers.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, beforeEach, describe, it } from 'node:test';
import { createApp } from '../server/index.js';
import { mcpToken } from '../server/mcpAuth.js';
import {
  approveDesktopAction,
  callDesktopTool,
  clearDesktopAnnotations,
  desktopPilotStatus,
  emergencyStopDesktop,
  registerDesktopDriver,
  registerDesktopOverlay,
  setDesktopMode,
  setDesktopPaused,
  type DesktopAnnotation,
} from '../server/desktopPilot.js';
import type { DesktopDriver } from '../server/windowsDesktopDriver.js';

describe('Skydive-style Desktop Pilot', () => {
  const clicks: Array<{ x: number; y: number; button?: string; doubleClick?: boolean }> = [];
  const typed: Array<{ text: string; submit?: boolean }> = [];
  let overlaySynced: DesktopAnnotation[] = [];
  let overlayCleared = 0;

  const mockDriver: DesktopDriver = {
    platform: () => 'win32',
    async listWindows() {
      return [
        {
          handle: '1001',
          title: 'Visual Studio Code',
          processName: 'Code',
          bounds: { x: 0, y: 0, width: 1440, height: 900 },
          focused: true,
        },
      ];
    },
    async captureScreen(windowTitle?: string) {
      return {
        png: Buffer.from('89504e470d0a1a0a', 'hex'),
        width: 1920,
        height: 1080,
        cursor: { x: 400, y: 300 },
        ...(windowTitle ? { windowTitle } : {}),
      };
    },
    async inspectUiTree() {
      return {
        windowTitle: 'Visual Studio Code',
        windowBounds: { x: 0, y: 0, width: 1440, height: 900 },
        elements: [
          {
            ref: 'd1',
            role: 'Button',
            name: '运行测试',
            bounds: { x: 100, y: 200, width: 80, height: 32 },
            cx: 140,
            cy: 216,
          },
        ],
      };
    },
    async focusWindow(target) {
      return target;
    },
    async click(x, y, button, doubleClick) {
      clicks.push({ x, y, button, doubleClick });
    },
    async typeText(text, submit) {
      typed.push({ text, submit });
    },
    async hotkey() {},
    async scroll() {},
  };

  beforeEach(() => {
    clicks.length = 0;
    typed.length = 0;
    overlaySynced = [];
    overlayCleared = 0;
    registerDesktopDriver(mockDriver);
    registerDesktopOverlay({
      syncAnnotations(items) {
        overlaySynced = items;
      },
      clear() {
        overlayCleared++;
        overlaySynced = [];
      },
    });
    setDesktopPaused(false);
    setDesktopMode('guide');
    clearDesktopAnnotations();
  });

  after(() => {
    registerDesktopOverlay(null);
    registerDesktopDriver(null);
  });

  it('guide mode allows observation & visual annotation but blocks mouse/keyboard control', async () => {
    const tree = await callDesktopTool('desktop_ui_tree', {}, 'Claude');
    assert.equal(tree.isError, undefined);
    assert.match(tree.content[0].type === 'text' ? tree.content[0].text : '', /\[d1\] Button "运行测试"/);

    const ann = await callDesktopTool('desktop_annotate', { ref: 'd1', label: '请点这里运行测试', step: 1 }, 'Claude');
    assert.equal(ann.isError, undefined);
    assert.equal(overlaySynced.length, 1);
    assert.equal(overlaySynced[0].x, 100);
    assert.equal(overlaySynced[0].label, '请点这里运行测试');

    const blocked = await callDesktopTool('desktop_click', { ref: 'd1' }, 'Claude');
    assert.equal(blocked.isError, true);
    assert.equal(clicks.length, 0);
  });

  it('off mode blocks all desktop tools', async () => {
    setDesktopMode('off');
    const shot = await callDesktopTool('desktop_screenshot', {}, 'Gemini');
    assert.equal(shot.isError, true);
  });

  it('assist mode highlights pending target and waits for user approval or denial', async () => {
    setDesktopMode('assist');
    await callDesktopTool('desktop_ui_tree', {}, 'Claude');

    // Approve path
    const p1 = callDesktopTool('desktop_click', { ref: 'd1' }, 'Claude');
    const st1 = desktopPilotStatus();
    assert.equal(st1.pending.length, 1);
    assert.equal(clicks.length, 0);
    assert.ok(overlaySynced.some((a) => a.kind === 'pending'));

    assert.equal(approveDesktopAction(st1.pending[0].id, true), true);
    const res1 = await p1;
    assert.equal(res1.isError, undefined);
    assert.equal(clicks.length, 1);
    assert.deepEqual({ x: clicks[0].x, y: clicks[0].y }, { x: 140, y: 216 });

    // Emergency stop denies pending action immediately
    const p2 = callDesktopTool('desktop_type', { text: '你好 Skydive', submit: true }, 'Claude');
    assert.equal(desktopPilotStatus().pending.length, 1);
    emergencyStopDesktop();
    const res2 = await p2;
    assert.equal(res2.isError, true);
    assert.equal(typed.length, 0);
    assert.equal(desktopPilotStatus().paused, true);
    assert.ok(overlayCleared > 0);
  });

  it('auto mode executes clicks & typing immediately while painting action feedback', async () => {
    setDesktopMode('auto');
    await callDesktopTool('desktop_ui_tree', {}, 'Codex');
    const rClick = await callDesktopTool('desktop_click', { ref: 'd1', doubleClick: true }, 'Codex');
    assert.equal(rClick.isError, undefined);
    assert.equal(clicks.length, 1);
    assert.equal(clicks[0].doubleClick, true);

    const rType = await callDesktopTool('desktop_type', { text: 'hello', submit: false }, 'Codex');
    assert.equal(rType.isError, undefined);
    assert.equal(typed.length, 1);
    assert.equal(typed[0].text, 'hello');
  });

  it('/mcp/desktop endpoint requires valid MCP Bearer token and serves tools/list', async () => {
    const server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const unauth = await fetch(`${base}/mcp/desktop`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      assert.equal(unauth.status, 401);

      const token = mcpToken();
      const auth = await fetch(`${base}/mcp/desktop?member=TestBot`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      });
      assert.equal(auth.status, 200);
      const body = (await auth.json()) as { result?: { tools?: Array<{ name: string }> } };
      const names = (body.result?.tools || []).map((t) => t.name);
      assert.ok(names.includes('desktop_screenshot'));
      assert.ok(names.includes('desktop_annotate'));
      assert.ok(names.includes('desktop_click'));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
