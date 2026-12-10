<div align="center">

# RINNE RELAY（环音协作工作台）

**纯本地多模型群聊协作与可视化工作流编排桌面应用**

<p>
  <strong>简体中文</strong> ·
  <a href="./README.en.md">English</a> ·
  <a href="./README.zh-TW.md">繁體中文</a> ·
  <a href="./README.ja.md">日本語</a> ·
  <a href="./README.ko.md">한국어</a>
</p>

</div>

> 纯本地优先的多模型协作桌面应用与可视化工作流工作室——严格仅绑定本机 `localhost`，零云端上传，内置 **Apple 液态毛玻璃**界面、**简洁 / 专业**双模式、原创看板娘 **Rinne（环音）**，以及 **Claude Canvas** 风格的分屏 DAG 工作流编排器。

将 **Claude**、**DeepSeek**、**豆包（Doubao）**、**Gemini / Antigravity（`agy`）**、**Codex / GPT**、**Ollama**、**WorkBuddy** 与 **AWS Quick** 汇集在同一个本地多 Agent 群聊工作室中：并行 `@点名` 多模型、自动互聊接力或双模型对抗辩论、可视化编排 12 类可执行节点工作流、分屏查看编辑本地代码与 Git Diff，并通过 **0 Token 保活长轮询**、**内置本地 MCP** 或 **单次文件夹桥接**让外部桌面 AI 随时响应。

> **接入订阅账号前必读：** 请先查阅 [使用说明与平台规则](docs/USAGE.md)，了解各平台订阅与 CLI 的自动化使用边界，确保合规使用。

---

## 最新版本亮点

- **Apple 液态毛玻璃重构与外观控制中心**
  - 参考 macOS Tahoe 打造三层通透度校准的毛玻璃质感（支持浅色、深色与终端 CRT 皮肤）、指针源点击水波纹、弹簧分段控件，以及集成主题、风格、字体（`黑体 / 衬线 / 等宽`）、字号（`紧凑 / 标准 / 舒展`）、回复展示和看板娘开关的「外观与显示」控制中心。
- **全局「简洁 / 专业」双模式分离**
  - **简洁模式**：聚焦纯净群聊与线性/并行步骤流（`步骤 / 产出`），隐藏复杂工程面板，新手也能直观选模型、加并行分支、加人工拍板并一键运行。
  - **专业模式**：开放完整分屏工作台，包含自由拖拽 ReactFlow 流程图（`流程图 / 步骤 / 产出`）、节点检查器、工作区与 Git Diff、改文件模式、演练预跑与扩展工具箱。
- **真实聊天室风格「简洁气泡 + 展开详情」**
  - 短回复像真实群聊一样直接呈现；长回复或含代码/表格/多小节的结构化回答自动提炼 2–3 行自然摘要并标注大纲/代码/表格信息，点击「**展开详情**」原地查看完整 Markdown，并支持在聊天室顶部或外观面板一键切换「**简洁气泡 / 全文模式**」。
- **主输入框与画布输入统一 + 「工作流 ▾」快捷面板**
  - 主输入框与分屏/全屏画布共用同一套输入内容与附件管线（本地上传、引用工作区文件、代码片段、整窗拖拽与 `Ctrl+V` 粘贴截图）。
  - 主输入框常驻「**工作流 ▾**」按钮，展开即可切换已有自定义/内置工作流、一键自动配模型、新建空白画布、AI 一句话搭流程或直接带附件启动运行。
- **可操作「运行前检查」与全链路成功反馈**
  - 简洁步骤页与专业流程图均可见运行前检查面板，并针对每类问题给出 **1 键解决方案**：外部成员未待命/离线时直接「**弹出并复制保活指令**」或行内直换在线成员；目录失效时一键切换默认目录并持久化写回当前聊天室（纯对话流程降级提醒不阻塞）；支持平滑定位高亮报错步骤。
  - 完整覆盖工作流启动、检查通过、全部完成三段成功反馈（翠绿成功卡片、聊天室完成总结、Toast 提示，一键直达「查看产出 / 导出 Markdown」）。
- **实时中英双语切换（`简体中文 / English`）**
  - 顶栏 `[ 中 | EN ]` 一键无刷新切换全界面语言并本地持久化。
- **正式消息流与「接单与处理中」托盘分离**
  - 正式消息流严格按模型实际回包顺序展示已完成/报错消息；等待与思考中的成员集中展示在底部实时托盘，带真实计时、单条取消、超时/确认弹窗提醒与行内手动粘贴兜底。
- **可视化工作流画布 2.0 与画布管理器**
  - 支持自由拖拽连线、原生并行阶段分组、人工拍板节点、不破坏分支拓扑的节点直删、实时进度 HUD、新手防踩坑建议、AI 生成工作流，以及带二次确认删除与内置模板复制的悬浮画布管理器。
- **原创看板娘 Rinne（环音）**
  - 多套高精透明立绘表情，随聊天室状态（空闲 / 监听 / 工作中 / 待拍板 / 完成 / 异常 / 休眠）动态切换。

---

## 核心功能一览

- **多模型并行群聊**
  - `@模型` / `@全员` 并行分发、输入框胶囊双向联动、自定义 AI 自动互聊接力轮数（`0 ~ ∞`）、头像与昵称定制、原生思考深度调节、单条 Token/额度追踪与真实在线状态（`⚡ 监听待命`、`工作中`、`就绪`、`未监听 · 需唤醒`、`离线`）。
- **12 类可执行工作流节点**
  - *AI 协作*：`AI 模型节点`、`并行分支`、`汇总与投票 (consensus)`、`双模型辩论 (debate)`、`审查修复循环 (review_loop)`
  - *流程控制*：`需求输入 (human_input)`、`条件分支 IF/ELSE (condition)`、`人工拍板关 (human_gate)`、`延时等待 (delay)`
  - *工具与 I/O*：`读取工作区文件 (file_read)`、`写入本地文件 (file_write)`、`Shell 命令 (shell)`、`HTTP / Webhook (http)`
- **分屏本地工作区与 Git 协作分支**
  - 懒加载目录树、快速搜索、代码高亮查看与在线编辑（`Ctrl+S`）、一键引用到对话；改文件模式下支持独立 Git worktree 与协作分支着色 Diff 审阅、合并或丢弃。
- **全形态 Agent 接入（CLI / API / 0-Token 保活 / 文件桥接 / MCP）**
  - **官方 CLI 与 API**：直连本地 `claude`、`agy`、`codex`、`ollama` 或 OpenAI / Azure OpenAI / Anthropic / Gemini API。
  - **全局 `chatroom` CLI**：提供 `join / wait / pull / reply / send / status / stop-wait` 等完整命令与 `--json` 输出。
  - **0 Token 心跳保活长轮询（`chatroom wait --heartbeat 15`）**：NDJSON 心跳流防断连、0 Token 空耗、重启自动重连、支持界面一键「停等」。
  - **单次文件夹桥接与内置本地 MCP Server**：本机 Streamable HTTP / JSON-RPC MCP 服务端 + 零常驻目录文件桥接。
- **扩展工作台与内置诊断中心**
  - 支持按成员作用域配置的 **技能（`/`）**（支持扫描本机 / 上传文件 / URL 三路导入）、**MCP / CLI 插件**、**全局知识库**、**提示词模板与定时任务**，以及应用内「连接诊断与常见问题解决」中心。

---

## 技术栈

- **前端**：React 19、TypeScript、Vite 6、`@xyflow/react`、`lucide-react`
- **后端**：Node.js、Express 5、Server-Sent Events (SSE)、MCP JSON-RPC（严格绑定 `127.0.0.1`）
- **桌面端**：Electron + `electron-builder`（Windows 免安装绿色包）
- **命令行工具**：`bin/chatroom.cjs` → `cli/chatroom.ts`（`npm link` 安装全局 `chatroom`）

---

## 快速开始

### 方式一：一键极速本地部署（推荐，自动测速优选国内镜像 + 自动安装构建）

```powershell
# 1. 浅克隆仓库（仅拉取最新提交，秒级完成）
git clone --depth 1 https://github.com/Asuka0622/agent-workflow-chatroom.git
cd agent-workflow-chatroom

# 2. Windows 直接双击 start.bat，或终端执行一键部署并启动：
.\start.bat
# macOS / Linux：
# ./start.sh
```

> `start.bat` / `start.sh`（即 `npm run start:fast`）会自动检测 `npmjs.org` 与 `npmmirror.com` 速度并择优安装依赖（已剥离桌面打包器与冗余资源，默认安装体积减半），并行构建前后端，待本机服务就绪后自动打开浏览器。

### 方式二：手动分步命令

```powershell
# 1. 安装依赖（已跳过慢速 audit/fund 校验与桌面打包器）
npm ci

# 2. 开发模式（后端 + Vite 热更新）
npm run dev

# 3. 并行构建并启动本地服务（localhost）
npm run build
npm start

# 4. 按需打包 Windows 桌面端（自动优选 Electron 镜像，生成 release/win-unpacked/Multi-Agent-Workflow.exe）
npm run desktop:dir

# 5. 可选：链接全局 `chatroom` CLI
npm link
chatroom status
```

---

## 本地数据隐私

所有运行期数据（聊天记录、成员配置、API Key、工作流模板、工作台技能/知识库与上传附件）均仅保存在你的本机目录（桌面端为 `%APPDATA%\agent-workflow\data`，开发模式为 `./data`），并已通过 `.gitignore` 严格排除，不会上传至 Git 或任何云端服务。
