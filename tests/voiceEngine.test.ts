import './helpers.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, beforeEach, describe, it } from 'node:test';
import { createApp } from '../server/index.js';
import {
  clearDesktopAnnotations,
  desktopPilotStatus,
  registerDesktopDriver,
  setDesktopMode,
  setDesktopPaused,
} from '../server/desktopPilot.js';
import {
  buildSkydiveVoicePrompt,
  detectVoiceCapabilities,
  showNumberedDesktopControls,
  tryLocalVoiceFastPath,
} from '../server/voiceEngine.js';
import type { DesktopDriver } from '../server/windowsDesktopDriver.js';

describe('Skydive Voice Engine & Opensky Fast-Path Router', () => {
  const clicks: Array<{ x: number; y: number; button?: string; doubleClick?: boolean }> = [];
  const scrolls: Array<{ dy: number }> = [];
  const hotkeys: string[] = [];

  const mockDriver: DesktopDriver = {
    platform: () => 'win32',
    async listWindows() {
      return [
        {
          handle: '2001',
          title: 'Edge Browser',
          processName: 'msedge',
          bounds: { x: 0, y: 0, width: 1280, height: 800 },
          focused: true,
        },
      ];
    },
    async captureScreen() {
      return { png: Buffer.from('89504e470d0a1a0a', 'hex'), width: 1280, height: 800, cursor: { x: 200, y: 200 } };
    },
    async inspectUiTree() {
      return {
        windowTitle: 'Edge Browser',
        elements: [
          { ref: 'd1', role: 'Button', name: '刷新', bounds: { x: 50, y: 40, width: 32, height: 32 }, cx: 66, cy: 56 },
          { ref: 'd2', role: 'Edit', name: '地址栏', bounds: { x: 100, y: 40, width: 420, height: 32 }, cx: 310, cy: 56 },
          { ref: 'd3', role: 'Button', name: '导出报告', bounds: { x: 540, y: 40, width: 96, height: 32 }, cx: 588, cy: 56 },
        ],
      };
    },
    async focusWindow(target) {
      return target;
    },
    async click(x, y, button, doubleClick) {
      clicks.push({ x, y, button, doubleClick });
    },
    async typeText() {},
    async hotkey(keys) {
      hotkeys.push(keys);
    },
    async scroll(dy) {
      scrolls.push({ dy });
    },
  };

  beforeEach(() => {
    clicks.length = 0;
    scrolls.length = 0;
    hotkeys.length = 0;
    registerDesktopDriver(mockDriver);
    setDesktopPaused(false);
    setDesktopMode('guide');
    clearDesktopAnnotations();
  });

  after(() => {
    registerDesktopDriver(null);
  });

  it('numbers interactive UI controls (Opensky Set-of-Mark) and clicks by Chinese number in auto mode', async () => {
    const numbered = await showNumberedDesktopControls();
    assert.equal(numbered.count, 3);
    assert.equal(desktopPilotStatus().annotations.length, 3);
    assert.equal(desktopPilotStatus().annotations[2].step, 3);

    // In guide mode, "点 3 号" is safely blocked and only highlights
    const blocked = await tryLocalVoiceFastPath('点三号');
    assert.equal(blocked.matched, true);
    assert.equal(blocked.ok, false);
    assert.equal(clicks.length, 0);

    // In auto mode, "点 3 号" clicks d3 (588, 56) directly with 0 LLM tokens
    setDesktopMode('auto');
    const executed = await tryLocalVoiceFastPath('点 3 号');
    assert.equal(executed.matched, true);
    assert.equal(executed.ok, true);
    assert.equal(clicks.length, 1);
    assert.deepEqual({ x: clicks[0].x, y: clicks[0].y }, { x: 588, y: 56 });
  });

  it('routes scroll, hotkeys, clear, and emergency stop via local fast-path while leaving complex commands for LLM', async () => {
    setDesktopMode('auto');

    const rScroll = await tryLocalVoiceFastPath('往下滚');
    assert.equal(rScroll.matched, true);
    assert.equal(rScroll.ok, true);
    assert.equal(scrolls[0].dy, 480);

    const rSave = await tryLocalVoiceFastPath('保存');
    assert.equal(rSave.matched, true);
    assert.equal(hotkeys[0], 'Ctrl+S');

    const rComplex = await tryLocalVoiceFastPath('帮我分析一下左边这个代码报错原因并标出修改位置');
    assert.equal(rComplex.matched, false);

    const rStop = await tryLocalVoiceFastPath('急停');
    assert.equal(rStop.matched, true);
    assert.equal(desktopPilotStatus().paused, true);
  });

  it('builds concise Skydive voice prompt and exposes /api/desktop/voice/status & /api/desktop/numbered', async () => {
    const prompt = buildSkydiveVoicePrompt('帮我找一下导出按钮在哪', 'guide');
    assert.match(prompt, /Skydive 语音指令/);
    assert.match(prompt, /仅引导/);

    const caps = await detectVoiceCapabilities();
    assert.equal(typeof caps.windowsOffline, 'boolean');

    const server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const st = await fetch(`${base}/api/desktop/voice/status`);
      assert.equal(st.status, 200);
      const stJson = (await st.json()) as { capabilities?: { voiceHotkey?: string } };
      assert.equal(stJson.capabilities?.voiceHotkey, 'Alt+Space');

      const numRes = await fetch(`${base}/api/desktop/numbered`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ maxBadges: 10 }),
      });
      assert.equal(numRes.status, 200);
      const numJson = (await numRes.json()) as { count?: number };
      assert.equal(numJson.count, 3);

      const fastCmd = await fetch(`${base}/api/desktop/voice/command`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transcript: '清除高亮' }),
      });
      assert.equal(fastCmd.status, 200);
      const fastJson = (await fastCmd.json()) as { fastPath?: boolean };
      assert.equal(fastJson.fastPath, true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
