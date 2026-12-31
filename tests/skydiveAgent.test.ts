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
  parseDecisionJson,
  registerSkydiveVlmCaller,
  runSkydiveTurn,
} from '../server/skydiveAgent.js';
import type { DesktopDriver } from '../server/windowsDesktopDriver.js';

describe('Opensky Small-Model Direct Skydive Loop', () => {
  const clicks: Array<{ x: number; y: number }> = [];
  const typed: string[] = [];
  let vlmCalls = 0;

  const mockDriver: DesktopDriver = {
    platform: () => 'win32',
    async listWindows() {
      return [];
    },
    async captureScreen() {
      return { png: Buffer.from('89504e470d0a1a0a', 'hex'), width: 1920, height: 1080, cursor: { x: 100, y: 100 } };
    },
    async captureCompactFrame() {
      return {
        jpeg: Buffer.from('ffd8ffe0', 'hex'),
        screenWidth: 1920,
        screenHeight: 1080,
        frameWidth: 1280,
        frameHeight: 720,
        cursor: { x: 100, y: 100 },
      };
    },
    async inspectUiTree() {
      return {
        windowTitle: 'Settings',
        elements: [
          { ref: 'd1', role: 'Button', name: '深色模式', bounds: { x: 300, y: 180, width: 120, height: 40 }, cx: 360, cy: 200 },
        ],
      };
    },
    async focusWindow(t) {
      return t;
    },
    async click(x, y) {
      clicks.push({ x, y });
    },
    async typeText(text) {
      typed.push(text);
    },
    async hotkey() {},
    async scroll() {},
  };

  beforeEach(() => {
    clicks.length = 0;
    typed.length = 0;
    vlmCalls = 0;
    registerDesktopDriver(mockDriver);
    setDesktopPaused(false);
    setDesktopMode('auto');
    clearDesktopAnnotations();
  });

  after(() => {
    registerSkydiveVlmCaller(null);
    registerDesktopDriver(null);
  });

  it('parses fenced or raw small-VLM JSON decisions cleanly', () => {
    const parsed = parseDecisionJson('```json\n{"say":"我来点深色模式","action":"click","ref":"d1","done":true}\n```');
    assert.equal(parsed.action, 'click');
    assert.equal(parsed.ref, 'd1');
    assert.equal(parsed.say, '我来点深色模式');
    assert.equal(parsed.done, true);
  });

  it('runs a multi-step Listen -> See -> Decide -> Act loop directly without chatroom or CLI', async () => {
    registerSkydiveVlmCaller(async () => {
      vlmCalls++;
      if (vlmCalls === 1) {
        return JSON.stringify({ say: '点击深色模式开关', action: 'click', ref: 'd1', done: false });
      }
      return JSON.stringify({ say: '已帮你切好深色模式', action: 'done', done: true });
    });

    const result = await runSkydiveTurn({ command: '帮我打开深色模式', mode: 'auto' });
    assert.equal(result.phase, 'done');
    assert.equal(vlmCalls, 2);
    assert.equal(clicks.length, 1);
    assert.deepEqual(clicks[0], { x: 360, y: 200 });
    assert.equal(result.replyText, '已帮你切好深色模式');
  });

  it('converts VLM click into safe screen highlight in guide mode without clicking', async () => {
    setDesktopMode('guide');
    registerSkydiveVlmCaller(async () =>
      JSON.stringify({ say: '深色模式开关在这里', action: 'click', ref: 'd1', label: '深色模式开关' }),
    );

    const result = await runSkydiveTurn({ command: '深色模式在哪', mode: 'guide' });
    assert.equal(result.phase, 'done');
    assert.equal(clicks.length, 0);
    assert.equal(desktopPilotStatus().annotations.length, 1);
    assert.equal(desktopPilotStatus().annotations[0].x, 300);
  });

  it('exposes /api/skydive/config and /api/skydive/run routes', async () => {
    registerSkydiveVlmCaller(async () => JSON.stringify({ say: '已完成查看', action: 'done', done: true }));
    const server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const cfg = await fetch(`${base}/api/skydive/config`);
      assert.equal(cfg.status, 200);
      const cfgJson = (await cfg.json()) as { presets?: Array<{ id: string }> };
      assert.ok((cfgJson.presets || []).some((p) => p.id === 'qwen3-vl:2b'));

      const run = await fetch(`${base}/api/skydive/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ command: '帮我看看现在屏幕上有什么' }),
      });
      assert.equal(run.status, 200);
      const runJson = (await run.json()) as { phase?: string; replyText?: string };
      assert.equal(runJson.phase, 'done');
      assert.equal(runJson.replyText, '已完成查看');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
