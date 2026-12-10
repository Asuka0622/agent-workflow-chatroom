<div align="center">

# RINNE RELAY (TIMELESS // STUDIO)

**Local-First Multi-Agent Group Chatroom & Visual Workflow Orchestrator**

<p>
  <a href="./README.md">简体中文</a> ·
  <strong>English</strong> ·
  <a href="./README.zh-TW.md">繁體中文</a> ·
  <a href="./README.ja.md">日本語</a> ·
  <a href="./README.ko.md">한국어</a>
</p>

</div>

> Pure local-first multi-model collaboration desktop app & visual workflow studio — strictly bound to `localhost`, zero cloud upload, featuring an **Apple Liquid Glass** interface, **Simple / Pro** dual modes, original operator mascot **Rinne (环音)**, and a **Claude Canvas**-style split-pane DAG orchestrator.

Bring **Claude**, **DeepSeek**, **Doubao**, **Gemini / Antigravity (`agy`)**, **Codex / GPT**, **Ollama**, **WorkBuddy**, and **AWS Quick** into one unified local multi-agent studio — `@mention` models in parallel, let them auto-relay or debate, orchestrate 12-node visual DAG workflows with real-time progress HUDs, inspect/edit local workspace code & Git diffs side-by-side, and keep external GUI agents responsive with **0-token keep-alive long-polling**, **built-in MCP**, or **single-turn folder File-Bridge**.

> **Before connecting subscriptions:** read [Usage & Platform Rules / 使用说明与平台规则](docs/USAGE.md) — which subscriptions and CLIs may be driven by a local tool like this, and how to stay within each vendor's terms.

---

## Highlights (Latest Version)

- **Apple Liquid Glass UI & Control Center (`外观与显示`)**
  - macOS-inspired 3-tier translucent glass surfaces (Light, Dark, and Terminal CRT skins), tactile pointer-origin tap waves, spring segmented controls, and a Control Center popover for theme, style, typography (`Sans / Serif / Mono`), text size (`Small / Standard / Large`), reply density, and mascot visibility.
- **Global Simple / Pro Dual Modes (`简洁 / 专业`)**
  - **Simple Mode**: streamlined group chat + linear/parallel Step Builder (`Steps / Output`), hiding advanced developer chrome so beginners can pick models, add parallel branches or human approval gates, and run in clicks.
  - **Pro Mode**: full split-pane workbench with free-drag ReactFlow DAG canvas (`Flow / Steps / Output`), node inspector, workspace Git diff, edit mode, dry-run, and workbench extensions.
- **Real Chatroom Concise Brief Replies (`简洁气泡 / 全文模式`)**
  - Short messages display directly like a native group chat; long or structured AI replies automatically condense into a clean 2–3 line brief with outline/code/table tags and 1-click **View details** / **Collapse to brief**, plus an instant global toggle (`Brief / Full`).
- **Unified Composer, Attachments & Workflow Quick Menu (`工作流 ▾`)**
  - Main chat composer and workflow canvas share one unified prompt + attachment pipeline (local upload, workspace file picker, code snippets, drag & drop, and `Ctrl+V` screenshot paste).
  - Click **Workflow ▾** right inside the main input bar to switch saved/built-in workflows, auto-assign online models, create a blank canvas, generate a workflow from one sentence with AI, or run immediately.
- **Actionable Pre-Run Preflight & Completion Feedback (`运行前检查`)**
  - Works across both Simple Steps and Pro Canvas views with structured diagnostics and 1-click fixes: pop-out & copy standby/bridge wake commands, swap step members inline, fix stale workspace paths (persisted per room; non-blocking warning for pure chat workflows), and jump straight to the offending step/node.
  - Full lifecycle feedback on launch, preflight pass, and workflow completion (emerald summary banner, chatroom completion summary card, toast notification, and 1-click **View Output / Export Markdown**).
- **Live Bilingual UI (`简体中文 / English`)**
  - Instant topbar `[ 中 | EN ]` switcher covering the entire app, persisted locally with zero reload.
- **Separated Formal Feed & Live Waiting Tray**
  - Finished replies land in strict actual arrival order while pending/thinking/bridge-waiting turns stay in a compact bottom **Live Waiting Tray** with real-time elapsed timers, per-message cancel, stall alerts, and inline manual paste fallback.
- **Visual Workflow Canvas 2.0 & Canvas Manager**
  - Free-drag `@xyflow/react` flowchart + beginner Steps view with native parallel stage groups, 1-click human approval gates, direct node deletion without dangling edges, real-time execution HUD, topology advisor, AI workflow generator, and a floating Canvas & Template Manager with 2-step delete confirmation and built-in template duplication.
- **Original Mascot Rinne (环音)**
  - High-resolution expression artworks dynamically reflecting live room state (`idle / listening / working / approval / done / error / sleep`).

---

## Key Features

- **Multi-Model Group Chatroom**
  - Parallel `@model` / `@All` dispatch with bidirectional composer pill sync, configurable AI-to-AI auto-relay rounds (`0 ~ ∞`), custom avatars, quick rename, native thinking-effort controls, per-message token/quota tracking, and truthful live presence (`Listening`, `Working`, `Ready`, `Not listening · Wake`, `Offline`).
- **12 Executable Workflow Node Types**
  - *AI Collaboration*: `LLM Step`, `Parallel Branches`, `Consensus / Voting (consensus)`, `Dual-Model Debate (debate)`, `Review & Fix Loop (review_loop)`
  - *Flow Control*: `Task Input (human_input)`, `IF/ELSE Condition (condition)`, `Human Approval Gate (human_gate)`, `Delay (delay)`
  - *Tools & I/O*: `Read Workspace Files (file_read)`, `Write Local File (file_write)`, `Shell Command (shell)`, `HTTP / Webhook (http)`
- **Split-Pane Local Workspace & Git Collaboration**
  - Lazy directory tree, instant search, code viewer & inline editor (`Ctrl+S`), 1-click quote to chat, per-reply isolated Git worktrees & collaboration branch diff review with merge/discard.
- **Universal Agent Connectivity (CLI / API / 0-Token Standby / File-Bridge / MCP)**
  - **Official CLIs & APIs**: Direct invocation of local CLIs (`claude`, `agy`, `codex`, `ollama`) or OpenAI / Azure OpenAI / Anthropic / Gemini APIs.
  - **Global `chatroom` CLI**: `chatroom join / wait / pull / reply / send / status / stop-wait` with `--json` output.
  - **0-Token Streaming Heartbeat Long-Poll (`chatroom wait --heartbeat 15`)**: NDJSON keep-alive stream prevents idle timeouts with 0 LLM tokens, auto-reconnects on restart, and supports remote stop-wait.
  - **Single-Turn Folder File-Bridge & Built-In Local MCP Server**: Streamable HTTP / JSON-RPC MCP endpoint on `localhost` plus zero-daemon folder task/reply bridge.
- **Workbench Extensions & Built-In Diagnostics**
  - Per-member **Skills (`/`)** with 3-way external importer (local scan / file upload / URL), **MCP / CLI Plugins**, **Global Knowledge Base**, **Prompt Templates & Schedules**, and an in-app **Diagnostics** center.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 6, `@xyflow/react`, `lucide-react`
- **Backend**: Node.js, Express 5, Server-Sent Events (SSE), MCP JSON-RPC, strictly bound to `127.0.0.1`
- **Desktop**: Electron + `electron-builder` (Windows unpacked / portable)
- **CLI Harness**: `bin/chatroom.cjs` → `cli/chatroom.ts` (`npm link` installs global `chatroom`)

---

## Quick Start

### Option 1: 1-Click Fast Local Deploy (Recommended — auto-picks fastest registry & parallel builds)

```powershell
# 1. Shallow clone (latest commit only)
git clone --depth 1 https://github.com/Asuka0622/agent-workflow-chatroom.git
cd agent-workflow-chatroom

# 2. Windows: double-click start.bat or run:
.\start.bat
# macOS / Linux:
# ./start.sh
```

> `start.bat` / `start.sh` (`npm run start:fast`) automatically picks the fastest npm registry for your network, installs only lightweight web/server dependencies (desktop packager is loaded on demand), builds server & frontend in parallel, and opens your browser as soon as `localhost` is ready.

### Option 2: Manual Commands

```powershell
# 1. Install dependencies
npm ci

# 2. Development mode (backend + Vite dev server)
npm run dev

# 3. Parallel production build & local web server (localhost)
npm run build
npm start

# 4. On-demand Windows desktop packaging (release/win-unpacked/Multi-Agent-Workflow.exe)
npm run desktop:dir

# 5. Optional: link global `chatroom` CLI
npm link
chatroom status
```

---

## Local Data Privacy

All runtime data (chat rooms, member profiles, API keys, workflow templates, workbench skills/knowledge, and uploads) is stored exclusively on your local machine (`%APPDATA%\agent-workflow\data` in desktop mode, or `./data` in dev mode) and is excluded from Git via `.gitignore`.
