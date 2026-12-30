// Skydive-style Local Desktop Pilot: screen vision, UI Automation inspection,
// live transparent screen guidance annotations, and guarded mouse/keyboard control.
// Exposes an authenticated MCP server at /mcp/desktop plus live SSE status & approval APIs.
import { EventEmitter } from 'node:events';
import type { JsonRpcRequest, JsonRpcResponse } from './mcpServer.js';
import type { McpServerSpec } from './mcpAttach.js';
import { mcpToken } from './mcpAuth.js';
import {
  createWindowsDesktopDriver,
  type DesktopDriver,
  type DesktopRect,
  type DesktopUiElement,
} from './windowsDesktopDriver.js';

export type DesktopPilotMode = 'off' | 'guide' | 'assist' | 'auto';

export interface DesktopAnnotation {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  step?: number;
  kind: 'guide' | 'pending' | 'action' | 'cursor';
  actor: string;
  createdAt: string;
  expiresAt: number;
}

export interface DesktopActivity {
  actor: string;
  action: string;
  kind: 'observe' | 'guide' | 'control' | 'blocked';
  at: string;
}

export interface PendingDesktopAction {
  id: string;
  actor: string;
  tool: string;
  summary: string;
  target?: { x: number; y: number; width?: number; height?: number; label?: string };
  createdAt: string;
  expiresAt: number;
}

export interface DesktopOverlayBridge {
  syncAnnotations(annotations: DesktopAnnotation[], hudText: string): void;
  clear(): void;
}

interface PendingResolver {
  info: PendingDesktopAction;
  resolve: (approved: boolean, reason?: string) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface NativeScreenCaptureProvider {
  captureCompactFrame(maxWidth: number, quality: number): Promise<{
    imageBase64: string;
    imageMime: 'image/jpeg';
    frameWidth: number;
    frameHeight: number;
    screenWidth: number;
    screenHeight: number;
    cursor: { x: number; y: number };
  }>;
}

const APPROVAL_TIMEOUT_MS = 45_000;

let driver: DesktopDriver | null = process.platform === 'win32' ? createWindowsDesktopDriver() : null;
let nativeCapture: NativeScreenCaptureProvider | null = null;
let overlayBridge: DesktopOverlayBridge | null = null;
let mode: DesktopPilotMode = process.platform === 'win32' ? 'guide' : 'off';
let paused = false;
let baseUrl = '';
const recent: DesktopActivity[] = [];
let annotations: DesktopAnnotation[] = [];
let lastElements: DesktopUiElement[] = [];
const pendingMap = new Map<string, PendingResolver>();

export const desktopEvents = new EventEmitter();

function pruneExpiredAnnotations(): void {
  const now = Date.now();
  const next = annotations.filter((a) => a.expiresAt > now);
  if (next.length !== annotations.length) {
    annotations = next;
    syncOverlay();
  }
}

function buildHudText(): string {
  if (paused) return 'Desktop Pilot 已急停暂停';
  if (pendingMap.size > 0) return `待确认操作 (${pendingMap.size}) · 按 Ctrl+Shift+Space 急停`;
  if (mode === 'guide') return 'Skydive 视觉引导模式（只看不点）· Ctrl+Shift+Space 急停';
  if (mode === 'assist') return 'Skydive 确认执行模式 · Ctrl+Shift+Space 急停';
  if (mode === 'auto') return 'Skydive 连续接管中 · 按 Ctrl+Shift+Space 立即接管';
  return '';
}

function syncOverlay(): void {
  const active = annotations.filter((a) => a.expiresAt > Date.now());
  annotations = active;
  if (overlayBridge) {
    if (active.length === 0 && pendingMap.size === 0) {
      overlayBridge.clear();
    } else {
      overlayBridge.syncAnnotations(active, buildHudText());
    }
  }
  desktopEvents.emit('annotations', active);
}

function emitStatus(): void {
  desktopEvents.emit('status', desktopPilotStatus());
}

function record(actor: string, action: string, kind: DesktopActivity['kind']): void {
  const entry: DesktopActivity = { actor, action, kind, at: new Date().toISOString() };
  recent.push(entry);
  if (recent.length > 60) recent.shift();
  desktopEvents.emit('activity', entry);
}

export function registerDesktopDriver(d: DesktopDriver | null): void {
  driver = d;
  emitStatus();
}

export function registerNativeScreenCapture(p: NativeScreenCaptureProvider | null): void {
  nativeCapture = p;
}

export function registerDesktopOverlay(bridge: DesktopOverlayBridge | null): void {
  overlayBridge = bridge;
  syncOverlay();
  emitStatus();
}

export function setDesktopEndpoint(url: string): void {
  baseUrl = url.replace(/\/$/, '');
}

export function desktopAvailable(): boolean {
  return driver !== null;
}

export function getDesktopMode(): DesktopPilotMode {
  return mode;
}

export function setDesktopMode(next: DesktopPilotMode): DesktopPilotMode {
  mode = next;
  if (next === 'off') {
    rejectAllPending('Desktop Pilot 已关闭');
    clearDesktopAnnotations();
  } else if (next === 'guide') {
    rejectAllPending('已切回「仅引导（只看不点）」模式');
  }
  syncOverlay();
  emitStatus();
  return mode;
}

export function setDesktopPaused(p: boolean, reason?: string): void {
  paused = p;
  if (p) {
    rejectAllPending(reason || '用户触发了紧急接管，已暂停桌面操作');
    clearDesktopAnnotations();
    record('用户', reason || '紧急接管 / 暂停桌面操控', 'blocked');
  } else {
    record('用户', '恢复桌面领航', 'observe');
  }
  syncOverlay();
  emitStatus();
}

export function emergencyStopDesktop(reason = '快捷键 Ctrl+Shift+Space 触发急停接管'): void {
  setDesktopPaused(true, reason);
}

export function addDesktopAnnotation(input: {
  x: number;
  y: number;
  width?: number;
  height?: number;
  label: string;
  step?: number;
  kind?: DesktopAnnotation['kind'];
  actor?: string;
  durationMs?: number;
}): DesktopAnnotation {
  pruneExpiredAnnotations();
  const dur = Math.max(1200, Math.min(30_000, Math.round(input.durationMs ?? 8000)));
  const ann: DesktopAnnotation = {
    id: `ann_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    x: Math.round(input.x),
    y: Math.round(input.y),
    width: Math.max(24, Math.round(input.width ?? 120)),
    height: Math.max(24, Math.round(input.height ?? 44)),
    label: String(input.label || '目标位置').slice(0, 120),
    ...(typeof input.step === 'number' ? { step: input.step } : {}),
    kind: input.kind || 'guide',
    actor: input.actor || 'Skydive',
    createdAt: new Date().toISOString(),
    expiresAt: Date.now() + dur,
  };
  annotations.push(ann);
  if (annotations.length > 12) annotations.shift();
  syncOverlay();
  setTimeout(() => pruneExpiredAnnotations(), dur + 60);
  return ann;
}

export function clearDesktopAnnotations(): void {
  annotations = [];
  syncOverlay();
}

export function listPendingDesktopActions(): PendingDesktopAction[] {
  return [...pendingMap.values()].map((p) => p.info);
}

export function approveDesktopAction(id: string, approved: boolean, reason?: string): boolean {
  const entry = pendingMap.get(id);
  if (!entry) return false;
  clearTimeout(entry.timer);
  pendingMap.delete(id);
  annotations = annotations.filter((a) => a.id !== `pending_${id}`);
  syncOverlay();
  emitStatus();
  entry.resolve(approved, reason);
  return true;
}

function rejectAllPending(reason: string): void {
  for (const [id, entry] of pendingMap.entries()) {
    clearTimeout(entry.timer);
    pendingMap.delete(id);
    entry.resolve(false, reason);
  }
  annotations = annotations.filter((a) => !a.id.startsWith('pending_'));
  syncOverlay();
  emitStatus();
}

export function desktopPilotStatus() {
  pruneExpiredAnnotations();
  return {
    available: desktopAvailable(),
    overlayAvailable: overlayBridge !== null,
    platform: driver?.platform() || process.platform,
    mode,
    paused,
    annotations: [...annotations],
    pending: listPendingDesktopActions(),
    recent: recent.slice(-16),
    hotkey: 'Ctrl+Shift+Space',
  };
}

export function desktopPilotSpec(memberName: string): McpServerSpec | null {
  if (!driver || !baseUrl || mode === 'off') return null;
  const token = mcpToken();
  return {
    key: 'desktop_pilot',
    name: '桌面领航 (Skydive)',
    kind: 'mcp_http',
    transport: 'http',
    url: `${baseUrl}/mcp/desktop?member=${encodeURIComponent(memberName || '成员')}`,
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  };
}

export const DESKTOP_TOOLS = [
  {
    name: 'desktop_status',
    description: 'Check Desktop Pilot (Skydive) safety mode (off/guide/assist/auto), pause state, and overlay availability.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'desktop_windows',
    description: 'List visible desktop windows with their titles, process names, bounds, and focus state.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'desktop_screenshot',
    description: 'Capture the primary desktop screen (or a named window) as an image along with screen size and cursor coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        windowTitle: { type: 'string', description: 'Optional partial window title to capture only that window.' },
      },
    },
  },
  {
    name: 'desktop_ui_tree',
    description:
      'Inspect interactive native UI Automation controls (buttons, inputs, tabs, menus) in the focused or named window. Returns ref IDs (d1, d2, ...) with exact screen coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        windowTitle: { type: 'string', description: 'Optional partial window title or handle.' },
        maxItems: { type: 'number', description: 'Max interactive controls to return (default 60, max 120).' },
      },
    },
  },
  {
    name: 'desktop_annotate',
    description:
      'Draw a Skydive-style live glowing highlight box & tooltip directly on the user screen to guide where to look or click (works in guide, assist, and auto modes without moving the mouse).',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Optional UI ref from desktop_ui_tree (auto-fills x/y/width/height).' },
        x: { type: 'number', description: 'Left X coordinate in screen pixels.' },
        y: { type: 'number', description: 'Top Y coordinate in screen pixels.' },
        width: { type: 'number', description: 'Highlight box width in pixels.' },
        height: { type: 'number', description: 'Highlight box height in pixels.' },
        label: { type: 'string', description: 'Short Chinese/English instruction shown beside the highlight box.' },
        step: { type: 'number', description: 'Optional step number badge (e.g. 1, 2, 3).' },
        durationMs: { type: 'number', description: 'How long to show the highlight in ms (default 8000, max 30000).' },
      },
      required: ['label'],
    },
  },
  {
    name: 'desktop_clear_annotations',
    description: 'Clear all active Skydive screen guidance highlights.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'desktop_focus_window',
    description: 'Bring a desktop window to the foreground by partial title or handle (requires assist or auto mode).',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Partial window title or numeric handle from desktop_windows.' },
      },
      required: ['target'],
    },
  },
  {
    name: 'desktop_click',
    description:
      'Click a UI control by ref (from desktop_ui_tree) or explicit screen coordinates x,y (requires assist or auto mode).',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Control ref from desktop_ui_tree (e.g. d3).' },
        x: { type: 'number', description: 'Screen X coordinate.' },
        y: { type: 'number', description: 'Screen Y coordinate.' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button (default left).' },
        doubleClick: { type: 'boolean', description: 'Double-click when true.' },
        label: { type: 'string', description: 'Short description of what is being clicked.' },
      },
    },
  },
  {
    name: 'desktop_type',
    description: 'Type text (Unicode/CJK supported) into the currently focused desktop input (requires assist or auto mode).',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to type.' },
        submit: { type: 'boolean', description: 'Press Enter after typing.' },
      },
      required: ['text'],
    },
  },
  {
    name: 'desktop_hotkey',
    description: 'Press a keyboard shortcut on the focused window, e.g. "Ctrl+S", "Alt+Tab", "Enter", "Escape" (requires assist or auto mode).',
    inputSchema: {
      type: 'object',
      properties: {
        keys: { type: 'string', description: 'Shortcut string such as Ctrl+C, Ctrl+Shift+P, Enter, Esc.' },
      },
      required: ['keys'],
    },
  },
  {
    name: 'desktop_scroll',
    description: 'Scroll the mouse wheel at the current or specified screen position (positive dy = scroll down; requires assist or auto mode).',
    inputSchema: {
      type: 'object',
      properties: {
        dy: { type: 'number', description: 'Scroll delta (e.g. 360 down, -360 up).' },
        x: { type: 'number', description: 'Optional screen X coordinate.' },
        y: { type: 'number', description: 'Optional screen Y coordinate.' },
      },
      required: ['dy'],
    },
  },
];

type ToolResult = {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>;
  isError?: boolean;
};

const okText = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }] });
const errText = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }], isError: true });

async function requestControlGate(
  actor: string,
  tool: string,
  summary: string,
  target?: { x: number; y: number; width?: number; height?: number; label?: string },
): Promise<{ allowed: boolean; reason?: string }> {
  if (paused) {
    record(actor, `拦截 ${summary}（已暂停接管）`, 'blocked');
    return { allowed: false, reason: '用户已暂停桌面领航（急停接管中），请等待用户恢复后再操作。' };
  }
  if (mode === 'off') {
    record(actor, `拦截 ${summary}（桌面领航已关闭）`, 'blocked');
    return { allowed: false, reason: '桌面领航当前处于「关闭」状态，请提示用户在顶栏开启。' };
  }
  if (mode === 'guide') {
    if (target) {
      addDesktopAnnotation({
        x: target.x - (target.width ? target.width / 2 : 50),
        y: target.y - (target.height ? target.height / 2 : 20),
        width: target.width ?? 100,
        height: target.height ?? 40,
        label: `建议操作：${summary}`,
        kind: 'guide',
        actor,
      });
    }
    record(actor, `仅引导模式拦截 ${summary}`, 'blocked');
    return {
      allowed: false,
      reason:
        '当前处于「仅引导（只看不点）」安全模式，禁止代点或敲键盘。你已可在屏幕上用 desktop_annotate 标出指引位置，或请用户切换为「确认执行 / 连续接管」模式。',
    };
  }
  if (mode === 'auto') {
    if (target) {
      addDesktopAnnotation({
        x: target.x - (target.width ? target.width / 2 : 44),
        y: target.y - (target.height ? target.height / 2 : 20),
        width: target.width ?? 88,
        height: target.height ?? 40,
        label: `${actor} · ${summary}`,
        kind: 'action',
        actor,
        durationMs: 2600,
      });
    }
    return { allowed: true };
  }

  // assist (Dry-Run confirmation) mode: highlight target on screen and wait for user approval
  const id = `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const now = Date.now();
  const info: PendingDesktopAction = {
    id,
    actor,
    tool,
    summary,
    target,
    createdAt: new Date(now).toISOString(),
    expiresAt: now + APPROVAL_TIMEOUT_MS,
  };

  if (target) {
    annotations.push({
      id: `pending_${id}`,
      x: Math.round(target.x - (target.width ? target.width / 2 : 52)),
      y: Math.round(target.y - (target.height ? target.height / 2 : 22)),
      width: Math.max(28, Math.round(target.width ?? 104)),
      height: Math.max(28, Math.round(target.height ?? 44)),
      label: `待确认：${summary}`,
      kind: 'pending',
      actor,
      createdAt: info.createdAt,
      expiresAt: info.expiresAt,
    });
    syncOverlay();
  }

  return await new Promise<{ allowed: boolean; reason?: string }>((resolve) => {
    const timer = setTimeout(() => {
      pendingMap.delete(id);
      annotations = annotations.filter((a) => a.id !== `pending_${id}`);
      syncOverlay();
      emitStatus();
      record(actor, `待确认超时自动拒绝：${summary}`, 'blocked');
      resolve({ allowed: false, reason: '等待用户确认超时（45秒），操作已自动取消。' });
    }, APPROVAL_TIMEOUT_MS);

    pendingMap.set(id, {
      info,
      timer,
      resolve: (approved, reason) => {
        if (!approved) {
          record(actor, `用户拒绝：${summary}`, 'blocked');
        }
        resolve({ allowed: approved, reason: reason || (approved ? undefined : '用户拒绝了此次桌面操作。') });
      },
    });
    emitStatus();
    desktopEvents.emit('pending', info);
  });
}

function resolveRefElement(ref?: string): DesktopUiElement | undefined {
  if (!ref) return undefined;
  const trimmed = ref.trim();
  return lastElements.find((e) => e.ref === trimmed);
}

export async function callDesktopTool(
  name: string,
  args: Record<string, unknown>,
  actor: string,
): Promise<ToolResult> {
  if (name === 'desktop_status') {
    return okText(JSON.stringify(desktopPilotStatus(), null, 2));
  }
  if (!driver) {
    return errText('当前运行环境不支持本地桌面控制驱动（需要 Windows 桌面环境）。');
  }
  if (mode === 'off') {
    return errText('桌面领航（Skydive）当前处于关闭状态。请让用户在顶部工具栏打开「桌面领航」并选择引导或执行模式。');
  }
  if (paused && name !== 'desktop_clear_annotations') {
    return errText('用户已触发桌面领航急停暂停，请先在回复中说明计划，等用户点击恢复后再继续。');
  }

  const d = driver;
  const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '');
  const num = (k: string) => (typeof args[k] === 'number' && Number.isFinite(args[k]) ? (args[k] as number) : undefined);

  try {
    switch (name) {
      case 'desktop_windows': {
        const wins = await d.listWindows();
        record(actor, `扫描桌面窗口 (${wins.length} 个)`, 'observe');
        const lines = wins.map(
          (w) =>
            `${w.focused ? '★ ' : '  '}[${w.handle}] ${w.title} (${w.processName || 'app'}) @ (${w.bounds.x},${w.bounds.y} ${w.bounds.width}×${w.bounds.height})`,
        );
        return okText(`当前可见桌面窗口 (${wins.length})：\n${lines.join('\n') || '（无）'}`);
      }

      case 'desktop_screenshot': {
        const winTitle = str('windowTitle') || undefined;
        const shot = await d.captureScreen(winTitle);
        record(actor, winTitle ? `截取窗口「${winTitle}」` : `截取主屏幕 (${shot.width}×${shot.height})`, 'observe');
        return {
          content: [
            {
              type: 'text',
              text: `已截屏：${shot.width}×${shot.height}，鼠标位置 (${shot.cursor.x}, ${shot.cursor.y})${shot.windowTitle ? `，窗口：${shot.windowTitle}` : ''}`,
            },
            { type: 'image', data: shot.png.toString('base64'), mimeType: 'image/png' },
          ],
        };
      }

      case 'desktop_ui_tree': {
        const winTitle = str('windowTitle') || undefined;
        const maxItems = num('maxItems') ?? 60;
        const tree = await d.inspectUiTree(winTitle, maxItems);
        lastElements = tree.elements;
        record(actor, `读取控件树「${tree.windowTitle || '当前窗口'}」(${tree.elements.length} 项)`, 'observe');
        const rows = tree.elements.map(
          (e) => `[${e.ref}] ${e.role} "${e.name}" center=(${e.cx},${e.cy}) box=(${e.bounds.x},${e.bounds.y},${e.bounds.width}×${e.bounds.height})`,
        );
        return okText(
          `窗口：${tree.windowTitle || '（当前焦点窗口）'}\n可交互控件 (${tree.elements.length})：\n${rows.join('\n') || '（未检测到可交互控件，可改用 desktop_screenshot 视觉坐标）'}`,
        );
      }

      case 'desktop_annotate': {
        const el = resolveRefElement(str('ref'));
        const x = el ? el.bounds.x : num('x');
        const y = el ? el.bounds.y : num('y');
        const width = el ? el.bounds.width : (num('width') ?? 120);
        const height = el ? el.bounds.height : (num('height') ?? 44);
        if (x === undefined || y === undefined) {
          return errText('desktop_annotate 需要提供有效 ref（来自 desktop_ui_tree）或屏幕坐标 x, y。');
        }
        const label = str('label') || (el ? `点击 ${el.name}` : '请看这里');
        const ann = addDesktopAnnotation({
          x,
          y,
          width,
          height,
          label,
          step: num('step'),
          kind: 'guide',
          actor,
          durationMs: num('durationMs'),
        });
        record(actor, `屏幕标注「${ann.label}」@ (${ann.x},${ann.y})`, 'guide');
        return okText(
          `已在屏幕 (${ann.x},${ann.y} ${ann.width}×${ann.height}) 标出引导框：「${ann.label}」${overlayBridge ? '（桌面悬浮高亮已显示）' : '（已在工作台实时面板显示）'}。`,
        );
      }

      case 'desktop_clear_annotations': {
        clearDesktopAnnotations();
        record(actor, '清除屏幕高亮标注', 'guide');
        return okText('已清除所有屏幕高亮标注。');
      }

      case 'desktop_focus_window': {
        const target = str('target');
        if (!target) return errText('请提供目标窗口标题或句柄 target。');
        const gate = await requestControlGate(actor, name, `切换到窗口「${target}」`);
        if (!gate.allowed) return errText(gate.reason || '操作未获批准。');
        const title = await d.focusWindow(target);
        record(actor, `切换窗口「${title}」`, 'control');
        return okText(`已将窗口「${title}」置顶聚焦。`);
      }

      case 'desktop_click': {
        const el = resolveRefElement(str('ref'));
        const x = el ? el.cx : num('x');
        const y = el ? el.cy : num('y');
        if (x === undefined || y === undefined) {
          return errText('desktop_click 需要提供 ref（来自 desktop_ui_tree）或明确坐标 x, y。');
        }
        const rawBtn = str('button');
        const button: 'left' | 'right' | 'middle' =
          rawBtn === 'right' || rawBtn === 'middle' ? rawBtn : 'left';
        const doubleClick = args.doubleClick === true;
        const desc = str('label') || (el ? `${el.role} "${el.name}"` : `(${Math.round(x)}, ${Math.round(y)})`);
        const summary = `${doubleClick ? '双击' : button === 'right' ? '右键点击' : '点击'} ${desc}`;
        const gate = await requestControlGate(actor, name, summary, {
          x,
          y,
          width: el?.bounds.width ?? 88,
          height: el?.bounds.height ?? 38,
          label: desc,
        });
        if (!gate.allowed) return errText(gate.reason || '操作未获批准。');
        await d.click(x, y, button, doubleClick);
        record(actor, summary, 'control');
        return okText(`已执行：${summary}。界面可能已变化，建议按需再调用 desktop_ui_tree 或 desktop_screenshot。`);
      }

      case 'desktop_type': {
        const payload = typeof args.text === 'string' ? args.text : '';
        if (!payload) return errText('desktop_type 需要非空 text。');
        const submit = args.submit === true;
        const preview = payload.length > 24 ? `${payload.slice(0, 24)}…` : payload;
        const summary = `输入文本「${preview}」${submit ? '并回车' : ''}`;
        const gate = await requestControlGate(actor, name, summary);
        if (!gate.allowed) return errText(gate.reason || '操作未获批准。');
        await d.typeText(payload, submit);
        record(actor, summary, 'control');
        return okText(`已完成输入${submit ? '并按下回车' : ''}。`);
      }

      case 'desktop_hotkey': {
        const keys = str('keys');
        if (!keys) return errText('desktop_hotkey 需要提供 keys（如 Ctrl+S、Enter）。');
        const summary = `按下快捷键 ${keys}`;
        const gate = await requestControlGate(actor, name, summary);
        if (!gate.allowed) return errText(gate.reason || '操作未获批准。');
        await d.hotkey(keys);
        record(actor, summary, 'control');
        return okText(`已发送快捷键：${keys}。`);
      }

      case 'desktop_scroll': {
        const dy = num('dy') ?? 360;
        const x = num('x');
        const y = num('y');
        const summary = `${dy >= 0 ? '向下' : '向上'}滚动 ${Math.abs(Math.round(dy))}px`;
        const gate = await requestControlGate(
          actor,
          name,
          summary,
          x !== undefined && y !== undefined ? { x, y, width: 72, height: 72, label: summary } : undefined,
        );
        if (!gate.allowed) return errText(gate.reason || '操作未获批准。');
        await d.scroll(dy, x, y);
        record(actor, summary, 'control');
        return okText(`已${summary}。`);
      }

      default:
        return errText(`未知桌面工具：${name}`);
    }
  } catch (err) {
    return errText(err instanceof Error ? err.message : String(err));
  }
}

export async function runDirectDesktopScreenshot(windowTitle?: string) {
  if (!driver) throw new Error('当前环境不支持桌面截屏');
  return driver.captureScreen(windowTitle);
}

export async function runDirectDesktopCompactFrame(maxWidth = 1280, quality = 72) {
  if (nativeCapture) {
    try {
      return await nativeCapture.captureCompactFrame(maxWidth, quality);
    } catch {
      // fall through to driver
    }
  }
  if (!driver) throw new Error('当前环境不支持桌面截屏');
  if (driver.captureCompactFrame) {
    const f = await driver.captureCompactFrame(maxWidth, quality);
    return {
      imageBase64: f.jpeg.toString('base64'),
      imageMime: 'image/jpeg' as const,
      frameWidth: f.frameWidth,
      frameHeight: f.frameHeight,
      screenWidth: f.screenWidth,
      screenHeight: f.screenHeight,
    };
  }
  const shot = await driver.captureScreen();
  return {
    imageBase64: shot.png.toString('base64'),
    imageMime: 'image/png' as const,
    frameWidth: shot.width,
    frameHeight: shot.height,
    screenWidth: shot.width,
    screenHeight: shot.height,
  };
}

export async function runDirectDesktopWindows() {
  if (!driver) throw new Error('当前环境不支持桌面窗口扫描');
  return driver.listWindows();
}

export async function runDirectDesktopUiTree(windowTitle?: string, maxItems = 40) {
  if (!driver) throw new Error('当前环境不支持桌面 UI 控件扫描');
  const tree = await driver.inspectUiTree(windowTitle, maxItems);
  lastElements = tree.elements;
  return tree;
}

/** JSON-RPC handler for /mcp/desktop */
export async function handleDesktopRpc(req: JsonRpcRequest, actor: string): Promise<JsonRpcResponse | null> {
  const id = req.id !== undefined ? req.id : null;
  const method = req.method || '';
  if (method.startsWith('notifications/')) return null;
  if (method === 'initialize') {
    const pv = typeof req.params?.protocolVersion === 'string' ? req.params.protocolVersion : '2025-03-26';
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: pv,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'desktop-pilot', version: '1.0.0' },
        instructions:
          'Skydive-style Local Desktop Pilot. Inspect windows/UI tree or take a screenshot, then use desktop_annotate to guide the user visually on screen (or desktop_click/type/hotkey when in assist/auto mode).',
      },
    };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: DESKTOP_TOOLS } };
  if (method === 'tools/call') {
    const name = String(req.params?.name || '');
    const args =
      req.params?.arguments && typeof req.params.arguments === 'object'
        ? (req.params.arguments as Record<string, unknown>)
        : {};
    return { jsonrpc: '2.0', id, result: await callDesktopTool(name, args, actor) };
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}
