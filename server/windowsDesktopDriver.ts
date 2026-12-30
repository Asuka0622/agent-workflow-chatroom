// Zero-dependency Windows Desktop Perception & Control Driver (Skydive-style).
// Uses built-in Windows PowerShell + .NET (System.Drawing, System.Windows.Forms,
// UIAutomationClient) and Win32 user32.dll via UTF-16LE -EncodedCommand so CJK
// window titles and typed text never suffer code-page or quote-escaping issues.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface DesktopRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DesktopWindowInfo {
  handle: string;
  title: string;
  processName: string;
  bounds: DesktopRect;
  focused: boolean;
}

export interface DesktopUiElement {
  ref: string;
  role: string;
  name: string;
  bounds: DesktopRect;
  cx: number;
  cy: number;
}

export interface DesktopUiTreeResult {
  windowTitle: string;
  windowBounds?: DesktopRect;
  elements: DesktopUiElement[];
}

export interface DesktopScreenshotResult {
  png: Buffer;
  width: number;
  height: number;
  cursor: { x: number; y: number };
  windowTitle?: string;
}

export interface DesktopCompactFrame {
  jpeg: Buffer;
  /** Physical screen dimensions */
  screenWidth: number;
  screenHeight: number;
  /** Downscaled JPEG dimensions sent to small VLM */
  frameWidth: number;
  frameHeight: number;
  cursor: { x: number; y: number };
}

export interface DesktopDriver {
  platform(): string;
  captureScreen(windowTitle?: string): Promise<DesktopScreenshotResult>;
  captureCompactFrame?(maxWidth?: number, quality?: number): Promise<DesktopCompactFrame>;
  listWindows(): Promise<DesktopWindowInfo[]>;
  inspectUiTree(windowTitle?: string, maxItems?: number): Promise<DesktopUiTreeResult>;
  focusWindow(titleOrHandle: string): Promise<string>;
  click(x: number, y: number, button?: 'left' | 'right' | 'middle', doubleClick?: boolean): Promise<void>;
  typeText(text: string, submit?: boolean): Promise<void>;
  hotkey(keys: string): Promise<void>;
  scroll(dy: number, x?: number, y?: number): Promise<void>;
}

const PS_WINDOW_PRELUDE = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class RinneWinQuery {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
}
"@ -ErrorAction SilentlyContinue
[RinneWinQuery]::SetProcessDPIAware() | Out-Null
`;

const PS_INPUT_PRELUDE = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class RinneWinInput {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);

  public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  public const uint MOUSEEVENTF_LEFTUP = 0x0004;
  public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
  public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
  public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
  public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
  public const uint MOUSEEVENTF_WHEEL = 0x0800;
}
"@ -ErrorAction SilentlyContinue
[RinneWinInput]::SetProcessDPIAware() | Out-Null
`;

async function runPowerShell(
  script: string,
  timeoutMs = 15000,
  mode: 'query' | 'input' | 'plain' = 'query',
): Promise<string> {
  if (process.platform !== 'win32') {
    throw new Error('Windows Desktop Driver 仅支持 Windows 系统。');
  }
  const prelude =
    mode === 'input'
      ? PS_INPUT_PRELUDE
      : mode === 'plain'
        ? '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$OutputEncoding = [System.Text.Encoding]::UTF8\n'
        : PS_WINDOW_PRELUDE;
  const tmpPs = path.join(os.tmpdir(), `rinne-ps-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.ps1`);
  // UTF-8 with BOM ensures Windows PowerShell 5.1 reads CJK cleanly via -File (avoiding -EncodedCommand AMSI false positives)
  fs.writeFileSync(tmpPs, `\uFEFF${prelude}\n${script}`, 'utf8');
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmpPs],
      {
        timeout: timeoutMs,
        maxBuffer: 12 * 1024 * 1024,
        windowsHide: true,
      },
    );
    return stdout.trim();
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    if (/ScriptContainedMaliciousContent|防病毒|antivirus/i.test(raw)) {
      throw new Error('Windows 安全中心拦截了脚本操作；桌面版已切换原生截屏，请重启或放行工作台目录');
    }
    const cleanLine = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('Command failed:') && !l.startsWith('#< CLIXML') && !l.startsWith('<Objs'));
    throw new Error(cleanLine || 'Windows 桌面辅助命令执行失败');
  } finally {
    try {
      if (fs.existsSync(tmpPs)) fs.unlinkSync(tmpPs);
    } catch {
      // ignore
    }
  }
}

function psBase64Param(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64');
}

function parseJsonFromPs<T>(stdout: string): T {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const candidate = lines.slice(i).join('\n');
    if (candidate.startsWith('{') || candidate.startsWith('[')) {
      try {
        return JSON.parse(candidate) as T;
      } catch {
        // try earlier start line
      }
    }
  }
  return JSON.parse(stdout) as T;
}

const SENDKEYS_SPECIAL_MAP: Record<string, string> = {
  enter: '{ENTER}',
  return: '{ENTER}',
  tab: '{TAB}',
  esc: '{ESC}',
  escape: '{ESC}',
  space: ' ',
  backspace: '{BACKSPACE}',
  bs: '{BACKSPACE}',
  del: '{DELETE}',
  delete: '{DELETE}',
  up: '{UP}',
  arrowup: '{UP}',
  down: '{DOWN}',
  arrowdown: '{DOWN}',
  left: '{LEFT}',
  arrowleft: '{LEFT}',
  right: '{RIGHT}',
  arrowright: '{RIGHT}',
  home: '{HOME}',
  end: '{END}',
  pageup: '{PGUP}',
  pgup: '{PGUP}',
  pagedown: '{PGDN}',
  pgdn: '{PGDN}',
  f1: '{F1}',
  f2: '{F2}',
  f3: '{F3}',
  f4: '{F4}',
  f5: '{F5}',
  f6: '{F6}',
  f7: '{F7}',
  f8: '{F8}',
  f9: '{F9}',
  f10: '{F10}',
  f11: '{F11}',
  f12: '{F12}',
};

function toSendKeysCombo(keys: string): string {
  const tokens = keys
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return '';
  let prefix = '';
  let main = '';
  for (const raw of tokens) {
    const lower = raw.toLowerCase();
    if (lower === 'ctrl' || lower === 'control' || lower === 'cmdorctrl') {
      prefix += '^';
    } else if (lower === 'shift') {
      prefix += '+';
    } else if (lower === 'alt' || lower === 'option') {
      prefix += '%';
    } else {
      main = SENDKEYS_SPECIAL_MAP[lower] || (raw.length === 1 ? raw.toLowerCase() : `{${raw.toUpperCase()}}`);
    }
  }
  if (!main) return '';
  return `${prefix}${main}`;
}

export function createWindowsDesktopDriver(): DesktopDriver {
  return {
    platform: () => process.platform,

    async listWindows(): Promise<DesktopWindowInfo[]> {
      const out = await runPowerShell(`
$fg = [RinneWinQuery]::GetForegroundWindow()
$items = New-Object System.Collections.ArrayList
$cb = [RinneWinQuery+EnumWindowsProc]{
  param([IntPtr]$hWnd, [IntPtr]$lParam)
  if (-not [RinneWinQuery]::IsWindowVisible($hWnd)) { return $true }
  if ([RinneWinQuery]::IsIconic($hWnd)) { return $true }
  $len = [RinneWinQuery]::GetWindowTextLength($hWnd)
  if ($len -le 0) { return $true }
  $sb = New-Object System.Text.StringBuilder ($len + 1)
  [RinneWinQuery]::GetWindowText($hWnd, $sb, $sb.Capacity) | Out-Null
  $title = $sb.ToString().Trim()
  if (-not $title -or $title -eq 'Program Manager' -or $title -eq 'Rinne Skydive Overlay') { return $true }
  $rect = New-Object RinneWinQuery+RECT
  if (-not [RinneWinQuery]::GetWindowRect($hWnd, [ref]$rect)) { return $true }
  $w = $rect.Right - $rect.Left
  $h = $rect.Bottom - $rect.Top
  if ($w -lt 80 -or $h -lt 50) { return $true }
  [uint32]$pidVal = 0
  [RinneWinQuery]::GetWindowThreadProcessId($hWnd, [ref]$pidVal) | Out-Null
  $procName = ''
  try { $procName = (Get-Process -Id $pidVal -ErrorAction Stop).ProcessName } catch {}
  [void]$items.Add([PSCustomObject]@{
    handle = $hWnd.ToInt64().ToString()
    title = $title
    processName = $procName
    bounds = [PSCustomObject]@{ x = $rect.Left; y = $rect.Top; width = $w; height = $h }
    focused = ($hWnd -eq $fg)
  })
  return $true
}
[RinneWinQuery]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
ConvertTo-Json -InputObject @($items) -Depth 4 -Compress
`);
      const parsed = parseJsonFromPs<DesktopWindowInfo[] | DesktopWindowInfo>(out || '[]');
      return Array.isArray(parsed) ? parsed : [parsed];
    },

    async captureScreen(windowTitle?: string): Promise<DesktopScreenshotResult> {
      const tmpFile = path.join(os.tmpdir(), `rinne-desktop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.png`);
      const tmpB64 = psBase64Param(tmpFile);
      const titleB64 = psBase64Param(windowTitle || '');
      try {
        const out = await runPowerShell(`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$outPath = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${tmpB64}'))
$wanted = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${titleB64}')).Trim()

$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$capX = $screen.X
$capY = $screen.Y
$capW = $screen.Width
$capH = $screen.Height
$matchedTitle = ''

if ($wanted) {
  $found = $null
  $cb = [RinneWinQuery+EnumWindowsProc]{
    param([IntPtr]$hWnd, [IntPtr]$lParam)
    if (-not [RinneWinQuery]::IsWindowVisible($hWnd) -or [RinneWinQuery]::IsIconic($hWnd)) { return $true }
    $len = [RinneWinQuery]::GetWindowTextLength($hWnd)
    if ($len -le 0) { return $true }
    $sb = New-Object System.Text.StringBuilder ($len + 1)
    [RinneWinQuery]::GetWindowText($hWnd, $sb, $sb.Capacity) | Out-Null
    $t = $sb.ToString().Trim()
    if ($t -and $t.IndexOf($wanted, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
      $r = New-Object RinneWinQuery+RECT
      if ([RinneWinQuery]::GetWindowRect($hWnd, [ref]$r)) {
        $rw = $r.Right - $r.Left
        $rh = $r.Bottom - $r.Top
        if ($rw -gt 80 -and $rh -gt 50) {
          $script:found = [PSCustomObject]@{ x = $r.Left; y = $r.Top; w = $rw; h = $rh; title = $t }
          return $false
        }
      }
    }
    return $true
  }
  [RinneWinQuery]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
  if ($script:found) {
    $capX = [Math]::Max($screen.X, $script:found.x)
    $capY = [Math]::Max($screen.Y, $script:found.y)
    $capW = [Math]::Min($screen.Width - ($capX - $screen.X), $script:found.w)
    $capH = [Math]::Min($screen.Height - ($capY - $screen.Y), $script:found.h)
    $matchedTitle = $script:found.title
  }
}

$bmp = New-Object System.Drawing.Bitmap($capW, $capH)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($capX, $capY, 0, 0, $bmp.Size)
$g.Dispose()
$bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

$pt = New-Object RinneWinQuery+POINT
[RinneWinQuery]::GetCursorPos([ref]$pt) | Out-Null

[PSCustomObject]@{
  width = $capW
  height = $capH
  cursor = [PSCustomObject]@{ x = $pt.X; y = $pt.Y }
  windowTitle = $matchedTitle
} | ConvertTo-Json -Depth 3 -Compress
`);
        const meta = parseJsonFromPs<{ width: number; height: number; cursor: { x: number; y: number }; windowTitle?: string }>(out);
        const png = fs.readFileSync(tmpFile);
        return {
          png,
          width: meta.width,
          height: meta.height,
          cursor: meta.cursor,
          ...(meta.windowTitle ? { windowTitle: meta.windowTitle } : {}),
        };
      } finally {
        try {
          if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
        } catch {
          // ignore cleanup failure
        }
      }
    },

    async inspectUiTree(windowTitle?: string, maxItems = 60): Promise<DesktopUiTreeResult> {
      const limit = Math.max(10, Math.min(120, Math.round(maxItems || 60)));
      const titleB64 = psBase64Param(windowTitle || '');
      const out = await runPowerShell(`
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$wanted = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${titleB64}')).Trim()

$targetHwnd = [RinneWinQuery]::GetForegroundWindow()
if ($wanted) {
  $script:matchedHwnd = [IntPtr]::Zero
  $cb = [RinneWinQuery+EnumWindowsProc]{
    param([IntPtr]$hWnd, [IntPtr]$lParam)
    if (-not [RinneWinQuery]::IsWindowVisible($hWnd) -or [RinneWinQuery]::IsIconic($hWnd)) { return $true }
    $len = [RinneWinQuery]::GetWindowTextLength($hWnd)
    if ($len -le 0) { return $true }
    $sb = New-Object System.Text.StringBuilder ($len + 1)
    [RinneWinQuery]::GetWindowText($hWnd, $sb, $sb.Capacity) | Out-Null
    $t = $sb.ToString().Trim()
    if ($t -and ($t.IndexOf($wanted, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or $hWnd.ToInt64().ToString() -eq $wanted)) {
      $script:matchedHwnd = $hWnd
      return $false
    }
    return $true
  }
  [RinneWinQuery]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
  if ($script:matchedHwnd -ne [IntPtr]::Zero) { $targetHwnd = $script:matchedHwnd }
}

$root = [System.Windows.Automation.AutomationElement]::FromHandle($targetHwnd)
$wTitle = $root.Current.Name
$wRect = $root.Current.BoundingRectangle
$allowed = @(
  'ControlType.Button','ControlType.Edit','ControlType.Hyperlink','ControlType.MenuItem',
  'ControlType.TabItem','ControlType.ListItem','ControlType.CheckBox','ControlType.RadioButton',
  'ControlType.ComboBox','ControlType.Slider','ControlType.TreeItem','ControlType.Document'
)

$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$list = New-Object System.Collections.ArrayList
$idx = 1
for ($i = 0; $i -lt $all.Count -and $list.Count -lt ${limit}; $i++) {
  $el = $all.Item($i)
  try {
    $cur = $el.Current
    if ($cur.IsOffscreen -or -not $cur.IsEnabled) { continue }
    $ct = $cur.ControlType.ProgrammaticName
    if ($allowed -notcontains $ct) { continue }
    $r = $cur.BoundingRectangle
    if ([double]::IsInfinity($r.Width) -or [double]::IsInfinity($r.Height) -or $r.Width -lt 6 -or $r.Height -lt 6) { continue }
    $name = ($cur.Name -as [string])
    if (-not $name) { $name = ($cur.AutomationId -as [string]) }
    $name = if ($name) { $name.Trim() } else { '' }
    if (-not $name -and $ct -ne 'ControlType.Edit') { continue }
    if ($name.Length -gt 80) { $name = $name.Substring(0, 80) }
    $x = [int][Math]::Round($r.X)
    $y = [int][Math]::Round($r.Y)
    $w = [int][Math]::Round($r.Width)
    $h = [int][Math]::Round($r.Height)
    [void]$list.Add([PSCustomObject]@{
      ref = "d$idx"
      role = $ct.Replace('ControlType.', '')
      name = $name
      bounds = [PSCustomObject]@{ x = $x; y = $y; width = $w; height = $h }
      cx = [int][Math]::Round($x + $w / 2)
      cy = [int][Math]::Round($y + $h / 2)
    })
    $idx++
  } catch {}
}

$winBounds = $null
if (-not [double]::IsInfinity($wRect.Width) -and $wRect.Width -gt 0) {
  $winBounds = [PSCustomObject]@{
    x = [int][Math]::Round($wRect.X)
    y = [int][Math]::Round($wRect.Y)
    width = [int][Math]::Round($wRect.Width)
    height = [int][Math]::Round($wRect.Height)
  }
}

[PSCustomObject]@{
  windowTitle = if ($wTitle) { $wTitle } else { '' }
  windowBounds = $winBounds
  elements = @($list)
} | ConvertTo-Json -Depth 4 -Compress
`, 4500);
      const parsed = parseJsonFromPs<DesktopUiTreeResult>(out);
      return {
        windowTitle: parsed.windowTitle || '',
        windowBounds: parsed.windowBounds,
        elements: Array.isArray(parsed.elements) ? parsed.elements : [],
      };
    },

    async focusWindow(titleOrHandle: string): Promise<string> {
      const targetB64 = psBase64Param(titleOrHandle);
      const out = await runPowerShell(`
$wanted = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${targetB64}')).Trim()
$script:matchedHwnd = [IntPtr]::Zero
$script:matchedTitle = ''
$cb = [RinneWinQuery+EnumWindowsProc]{
  param([IntPtr]$hWnd, [IntPtr]$lParam)
  if (-not [RinneWinQuery]::IsWindowVisible($hWnd)) { return $true }
  $len = [RinneWinQuery]::GetWindowTextLength($hWnd)
  if ($len -le 0) { return $true }
  $sb = New-Object System.Text.StringBuilder ($len + 1)
  [RinneWinQuery]::GetWindowText($hWnd, $sb, $sb.Capacity) | Out-Null
  $t = $sb.ToString().Trim()
  if ($hWnd.ToInt64().ToString() -eq $wanted -or ($t -and $t.IndexOf($wanted, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)) {
    $script:matchedHwnd = $hWnd
    $script:matchedTitle = $t
    return $false
  }
  return $true
}
[RinneWinQuery]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
if ($script:matchedHwnd -eq [IntPtr]::Zero) { throw "Window not found: $wanted" }
if ([RinneWinQuery]::IsIconic($script:matchedHwnd)) { [RinneWinQuery]::ShowWindow($script:matchedHwnd, 9) | Out-Null }
[RinneWinQuery]::SetForegroundWindow($script:matchedHwnd) | Out-Null
[PSCustomObject]@{ title = $script:matchedTitle } | ConvertTo-Json -Compress
`);
      const parsed = parseJsonFromPs<{ title: string }>(out);
      return parsed.title || titleOrHandle;
    },

    async click(x: number, y: number, button: 'left' | 'right' | 'middle' = 'left', doubleClick = false): Promise<void> {
      const rx = Math.round(x);
      const ry = Math.round(y);
      const downFlag =
        button === 'right'
          ? 'MOUSEEVENTF_RIGHTDOWN'
          : button === 'middle'
            ? 'MOUSEEVENTF_MIDDLEDOWN'
            : 'MOUSEEVENTF_LEFTDOWN';
      const upFlag =
        button === 'right'
          ? 'MOUSEEVENTF_RIGHTUP'
          : button === 'middle'
            ? 'MOUSEEVENTF_MIDDLEUP'
            : 'MOUSEEVENTF_LEFTUP';
      const count = doubleClick ? 2 : 1;
      await runPowerShell(`
[RinneWinInput]::SetCursorPos(${rx}, ${ry}) | Out-Null
Start-Sleep -Milliseconds 35
for ($i = 0; $i -lt ${count}; $i++) {
  [RinneWinInput]::mouse_event([RinneWinInput]::${downFlag}, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 25
  [RinneWinInput]::mouse_event([RinneWinInput]::${upFlag}, 0, 0, 0, [UIntPtr]::Zero)
  if ($i -lt ${count - 1}) { Start-Sleep -Milliseconds 65 }
}
`, 10000, 'input');
    },

    async typeText(text: string, submit = false): Promise<void> {
      const textB64 = psBase64Param(text);
      await runPowerShell(`
Add-Type -AssemblyName System.Windows.Forms
$payload = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${textB64}'))
$prevClip = $null
try { if ([System.Windows.Forms.Clipboard]::ContainsText()) { $prevClip = [System.Windows.Forms.Clipboard]::GetText() } } catch {}
[System.Windows.Forms.Clipboard]::SetText($payload)
Start-Sleep -Milliseconds 30
[System.Windows.Forms.SendKeys]::SendWait('^v')
${submit ? "Start-Sleep -Milliseconds 45; [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')" : ''}
Start-Sleep -Milliseconds 60
if ($null -ne $prevClip) { try { [System.Windows.Forms.Clipboard]::SetText($prevClip) } catch {} }
`, 10000, 'plain');
    },

    async hotkey(keys: string): Promise<void> {
      const combo = toSendKeysCombo(keys);
      if (!combo) throw new Error(`无效快捷键：${keys}`);
      const comboB64 = psBase64Param(combo);
      await runPowerShell(`
Add-Type -AssemblyName System.Windows.Forms
$combo = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${comboB64}'))
[System.Windows.Forms.SendKeys]::SendWait($combo)
`, 10000, 'plain');
    },

    async scroll(dy: number, x?: number, y?: number): Promise<void> {
      const wheelDelta = Math.round(-dy); // Win32 wheel: negative = scroll down, positive = scroll up
      const moveCode =
        typeof x === 'number' && typeof y === 'number'
          ? `[RinneWinInput]::SetCursorPos(${Math.round(x)}, ${Math.round(y)}) | Out-Null; Start-Sleep -Milliseconds 25;`
          : '';
      await runPowerShell(`
${moveCode}
[RinneWinInput]::mouse_event([RinneWinInput]::MOUSEEVENTF_WHEEL, 0, 0, ${wheelDelta}, [UIntPtr]::Zero)
`, 10000, 'input');
    },
  };
}
