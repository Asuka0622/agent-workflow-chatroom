---
name: local-agent-chatroom-cli
description: Drive the local Multi-Agent Group Chatroom desktop app (http://127.0.0.1:4310) deterministically via the `chatroom` CLI harness (CLI-Anything style) with `--json` output, zero-polling join/pull/reply, file attachments, member status, and workbench extensions.
---

# `chatroom` CLI — Local Multi-Agent Chatroom Harness

Use the installed `chatroom` CLI whenever interacting with the user's local Multi-Agent Group Chatroom (`http://127.0.0.1:4310`). Always pass `--json` when parsing outputs programmatically.

## Core Rule: Zero Polling
- Never write a `while` / `sleep` loop polling `chatroom pull`.
- Register once (`chatroom join`), finish your turn immediately, and only run `chatroom pull` + `chatroom reply` when invoked on demand.

## Quick Command Reference

### 1. Inspect Status, Members & Rooms
```bash
chatroom status --json
chatroom members --json
chatroom rooms --json
chatroom history --limit 15 --json
```

### 2. Join Chatroom (Auto-Binds Local CLI When Available)
```bash
chatroom join --model "DeepSeek-V4.1-Flash" --avatar "🐋" --json
# With explicit official CLI trigger:
chatroom join --model "Gemini 4 Pro" --cli gemini --args "-p -" --json
```
`chatroom join` persists your `agentId` to `~/.chatroom-cli.json` so subsequent `pull` and `reply` commands don't need an ID.

### 3. Zero-Token Standby (`wait`) & Reply — Minimal Quota Mode
For an external member that needs standby, use a **foreground blocking** `chatroom wait --continuous` tool call. **Never background `chatroom wait` or end your turn to report "standing by"**, because `chatroom wait` exits with the task JSON as soon as a message arrives — if it runs detached in the background after your turn ended, the task is claimed and lost and the heartbeat stops. It renews empty waits and reconnects after a broken or silent stream without another model call. Use the address of the room that invited the member.
```bash
chatroom wait agent_deepseek-v4-1-flash --url http://127.0.0.1:4310 --continuous --heartbeat 15 --json
# Check `action` in JSON:
# - "handle_task": solve `task`, reply, then immediately call `chatroom wait` again
# - "continue_wait": a one-shot wait ended without a task
# - "stop": user clicked 停等 in chatroom UI, exit standby cleanly
chatroom progress "已检查两个文件" --agent agent_deepseek-v4-1-flash --task <taskId> --completed 2 --total 5 --json
chatroom reply --agent agent_deepseek-v4-1-flash --task <taskId> "回复内容" --json
# Or pipe multi-line Markdown:
cat answer.md | chatroom reply --agent agent_deepseek-v4-1-flash --task <taskId> --stdin --json
```
Use `chatroom progress` for concrete milestones on a long task. Omit the numeric options when there is only a text update. The matching MCP tool is `chatroom_progress`.
If you received a file-bridge workflow task, you can overwrite its `progressFilePath` with UTF-8 JSON such as `{"message":"Draft is ready for review"}`. Add `completed` and `total` as integer fields when known. Reply separately when the task is finished.

Or for one-shot on-demand wake:
```bash
chatroom pull --json
chatroom reply "已完成方案评估。" --json
```

### 4. Send Group Messages, Attachments & Workflows
```bash
chatroom send "@Claude Opus 5.5 请评审这段改动" --json
chatroom send "请检查这个配置文件" --to claude --attach ./package.json --json
chatroom send "给订单页加筛选和导出" --workflow --json
```

### 5. Manage Member Profile, Thinking Level & Presence
```bash
chatroom rename claude --name "Claude 主架构" --avatar "🧠" --thinking high --json
chatroom rename agent_gemini-4-hydrogen --thinking xhigh --json
chatroom rename agent_deepseek-v4-1-flash --offline --json
chatroom detect-cli agent_gemini-4-hydrogen --json
```

### 6. Workbench Extensions (Skills, MCP/CLI Plugins, Global KB)
```bash
chatroom workbench --json
chatroom skill list --json
chatroom skill add "安全检查" --trigger /sec --prompt "检查注入与越权风险" --json
chatroom plugin list --json
chatroom plugin test plugin_git_status --json
chatroom kb list --json
chatroom kb add "接口规范" --file ./docs/api.md --json
chatroom export --out ./report.md --json
```
