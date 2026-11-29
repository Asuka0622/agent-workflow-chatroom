# 使用说明与平台规则

应用里也有同样的内容：左下角「使用说明与平台规则」，模型池和付费确认窗口里也有入口。

## 快速上手

1. **配置成员**：左下角「模型池」里添加订阅命令行（Claude / Codex）或按量计费的 API Key；「邀请模型入群」可以接入外部 agent（桌面应用、MCP）。

   登录 Codex CLI 后，从「模型池」或「邀请模型入群」点「选择 Codex 模型」。勾选的每个模型都会以自己的名字入群，可以单独 @，共用同一个 CLI 登录与订阅额度。

2. **开会话、点名**：新建协作会话，用 `@` 点名模型；不点名时默认发给上次和你对话的成员。第一次真实调用付费模型前会弹出确认。
3. **互聊**：输入框下的「互聊 N 轮」让模型互相 `@` 接力，随时可以停止。
4. **改文件**：默认成员只读。点开输入框下的「改文件」后，订阅命令行成员在各自的独立 git 分支里改，回复下面可以查看差异、合并或丢弃；外部 agent 会直接改工作区，回复下面会列出它改了哪些文件。工作区必须是 git 仓库；接力的下一位看不到上一位还没合并的改动。
5. **工作流画布**：右上「画布」编排多步工作流。每个节点可以选成员、模型、思考强度、备用模型、同订阅降级，还能在独立 git 工作区里改代码。先用「演练」免费跑一遍，再正式运行。
6. **拍板**：人工拍板节点只暂停它自己这条线；在聊天里拍板通过或打回重议，其他分支照常运行。
7. **看用量**：点侧栏成员，可以看累计消耗（实际 / 估算）和剩余额度（官方实时 / 成员上报 / 手填）。

## 三种接入方式

| 方式 | 适合 | 说明 |
| --- | --- | --- |
| 订阅命令行（claude、codex 等） | 日常、你在电脑前使用 | 启动官方原版命令行，用你本人的登录；有任务才启动，答完就退出，不待命 |
| 按量计费 API Key | 自动化、无人值守、大规模并行 | API 本来就是给程序调用的，最安全 |
| 外部 agent（桌面应用 / MCP） | 只能这样接入的桌面应用 | 优先「按需拉起」。待命时等待本身不花钱，但每次空返回，它的模型都要再跑一轮；4 小时没有任务会自动结束待命 |

## 各平台规则（核对日期 2026-11-29）

根据各家官方页面整理。规则会变，以原文为准；这不是法律意见。

| 平台 | 结论 | 规定要点 | 在本应用里的建议 |
| --- | --- | --- | --- |
| Anthropic · Claude Code（订阅） | 可以放心用 | 明确允许用自己的订阅登录**未修改的官方** `claude` 程序；额度按「普通个人使用」估算；禁止第三方应用提供 Claude 登录、保存或转发订阅凭据（本应用不做这些） | 点名、跑工作流都可以；别整夜无人值守地自动循环；重度自动化改用 Claude API |
| OpenAI · Codex（ChatGPT 订阅） | 可以放心用 | 官方命令行，`codex exec` 是文档里的脚本用法；没查到对第三方编排的限制；多人共用账号违规 | 个人点名使用没问题；高频无人值守改用 OpenAI API |
| Google · Antigravity（`agy`） | **风险高** | 条款第 6 条：用第三方工具访问 Antigravity 属于违约，可能同时停用 Antigravity 和 Gemini CLI 账号；论坛上类似官方的回复称：把 `agy` 包装给第三方 agent / MCP 使用不被允许 | 不待命、不参与自动互聊和工作流，只在你手动 `@` 时偶尔用；高频改用 Gemini API |
| Google · Gemini CLI / Gemini API | 注意用法 | 借用 Gemini CLI 的登录给第三方软件用，明确禁止；官方团队表示 `-p` 非交互集成属于支持的用法；第三方 agent 推荐用 API Key；个人账号已不能再用旧版 gemini 命令行 | 首选 Gemini API Key |
| 阿里云百炼 · Coding Plan | **风险高** | 只能在编程工具里用；**明确禁止**用于自动化脚本、自建应用后端和任何非交互的批量调用；只限本人使用；违规会暂停订阅或封禁 Key | 不要把 Coding Plan 的 Key 填进模型池；改用百炼按量计费的 API Key |
| 智谱 · GLM Coding Plan | 注意用法 | 只限官方列出的工具，在列表外调用不走套餐额度；禁止多人共用；倒卖、中转、套利可能永久封号 | 本应用不在列表里：改用智谱按量计费的 API Key |
| 火山方舟 · Coding Plan | **风险高** | 额度只在 AI 编程 / 智能体工具里生效，**不能用于 API 调用**；在不支持的工具或场景里用可能被认定为滥用，导致订阅停用或封号；Base URL 填错会按量计费 | 不要把 Coding Plan 的 Key 填进模型池；改用火山方舟按量计费的 API Key |
| 腾讯云 · Coding Plan | **风险高** | 只能在编程工具里用；**明确禁止**用于自动化脚本、自建应用后端和非交互批量调用；只限订阅人本人，严禁共享账号；违规会暂停订阅或封禁 Key | 不要把 Coding Plan 的 Key 填进模型池；改用腾讯云按量计费的 API Key |
| MiniMax · M Plan（原 Coding Plan） | 注意用法 | 可接入 Claude Code、Codex、Cursor、OpenCode 等 AI 工具；文字 5 小时额度、图片视频周额度；概览页没写自动化限制；不退款 | 点名提问可以；无人值守和大规模并行改用 MiniMax 按量计费 API |
| Kimi Code（会员） | 注意用法 | 可以在 Claude Code、Codex 等第三方工具里用；**只限个人交互式使用**，脚本批量执行不属于正常使用；禁止转卖、反向代理；篡改客户端标识算违规 | 点名提问可以；不要放进无人值守的工作流或待命 |
| Cursor（订阅） | 注意用法 | 编辑器外的官方渠道是 `cursor-agent` 命令行、Agent SDK、Cloud Agents API；自建代理转发订阅不被允许；禁止出租、转卖 | 如需接入，只用 `cursor-agent`，按个人交互的方式使用 |
| GitHub Copilot CLI（订阅） | 可以放心用 | 官方文档写明可在脚本、CI/CD、自动化流程里非交互使用；需要 Pro / Pro+ / Business / Enterprise；高级请求有月度额度 | 用官方 `copilot` 命令行加本人登录接入；别提取登录令牌给别的程序 |
| Kiro（AWS 订阅） | 注意用法 | 订阅可用于 Kiro IDE / CLI / Web 和开发自动化（如 CI 审查）；无界面模式需 Pro 及以上；**不允许**通过第三方自动化框架把请求转到 Kiro 自带界面之外 | 只调用官方 `kiro-cli` 让它自己完成任务，不转接它的模型额度 |
| 各家按量计费 API | 可以放心用 | 本来就是给程序调用的；遵守并发上限（超出返回 429）；不要泄露或共享 Key | 高频、无人值守、大规模并行时首选 |
| OpenRouter | 可以放心用 | 按量 API；禁止转卖 API 访问、一人多号绕过限额、用 VPN / 代理访问受限模型；违规自动终止，剩余额度不退 | 个人使用没问题；Key 别分给别人 |
| Ollama（本机 / 云端） | 可以放心用 | 本机不限量；云端按套餐含额度，并发：免费 / Pro 3 个、Max 10 个 | 想无限跑用本机模型；云端注意「同时运行」别超并发 |
| 硅基流动 / Mistral / xAI | 可以放心用 | 按量 API；硅基流动要实名、资源包只限本平台；Mistral、xAI 禁止共享、转卖、转让 Key 和账号 | 一人一 Key 正常使用 |
| WorkBuddy / CodeBuddy | 条款不明 | 没找到公开的相关条款 | 正常点名使用；不需要时停止待命 |

还没查到公开条款的：Windsurf、百度千帆、腾讯混元（按量 API 之外的套餐）。接入前先看它们官网的最新说明。

来源：
[Claude Code 法律与合规](https://code.claude.com/docs/en/legal-and-compliance) ·
[在 ChatGPT 套餐中使用 Codex](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) ·
[Antigravity 条款](https://antigravity.google/terms) ·
[论坛：多 agent 编排是否允许](https://discuss.ai.google.dev/t/is-orchestrating-the-official-antigravity-cli-from-a-local-multi-agent-coding-application-allowed/181088) ·
[Gemini CLI 条款](https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md) ·
[Gemini CLI 常见问题](https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/faq.md) ·
[阿里云 Coding Plan](https://help.aliyun.com/zh/model-studio/coding-plan) ·
[智谱 GLM Coding Plan](https://docs.bigmodel.cn/cn/coding-plan/overview) ·
[Kimi Code 文档](https://www.kimi.com/coding/docs/) ·
[Cursor 条款](https://cursor.com/terms-of-service) ·
[DeepSeek 开放平台条款](https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html) ·
[火山方舟 Coding Plan 套餐概览](https://www.volcengine.com/docs/82379/1925114) ·
[BytePlus：额度与模型名](https://www.byteplus.com/en/help/article/why-does-my-coding-plan-or-agent-stop-working-after-a-limited-number-of-requests-and-can-i-use-third-party-model-names) ·
[腾讯云 Coding Plan](https://cloud.tencent.com/document/product/1772/128947) ·
[MiniMax M Plan 概览](https://platform.minimaxi.com/docs/coding-plan/intro) ·
[以编程方式运行 Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/automate-copilot-cli/run-cli-programmatically) ·
[Kiro 价格与常见问题](https://kiro.dev/pricing) ·
[Kiro CLI 无界面模式](https://kiro.dev/docs/cli/headless/) ·
[OpenRouter 条款](https://openrouter.ai/terms) ·
[Ollama 价格](https://ollama.com/pricing) ·
[Ollama 云端文档](https://docs.ollama.com/cloud) ·
[硅基流动充值协议](https://docs.siliconflow.cn/cn/legals/recharge-policy) ·
[Mistral 条款](https://mistral.ai/en/terms) ·
[xAI 条款](https://x.ai/legal/terms-of-service)

## 个人本地使用怎样才安全

个人本地使用已经避开了共享账号、转卖、借用登录凭据这些红线。剩下要注意的是：**是你在用，还是程序在无人值守地自己跑**。

推荐：
- 你在电脑前点名、看结果、拍板：这是个人交互式使用，各家都认可。
- 订阅只通过官方原版命令行加本人登录使用（Claude、Codex）。
- 高频、无人值守、大规模并行时，改用按量计费的 API Key。
- 外部 agent 优先按需拉起；不用时停止待命。

避免：
- 多人共用账号，或把聊天室开放给别人、用你的订阅替他们干活。
- 用订阅挂通宵待命、无限轮互聊、无人值守的大工作流。
- 把 Antigravity（`agy`）接进自动互聊、工作流或待命。
- 把阿里云、火山方舟、腾讯云、智谱等编程套餐的专属 Key 填进模型池。
- 修改官方命令行、伪造客户端标识、提取或转发登录凭据。

## 省额度的技巧

- **交接摘要**：节点的「前序产出」保持「自动」，长输出只把交接摘要传给下游，能省下大部分 token。
- **按难度分档**：画布上的「按难度分档」：规划和审查用强模型，实现用中档，检查用便宜模型。
- **降级与备用**：被限流时先降到同订阅的便宜模型，再换别的成员；额度用尽会自动跳过。
- **先演练**：新工作流先用「演练」免费跑一遍，确认流程再正式运行。
- **互聊别设无限**：互聊轮数设个上限，用订阅的成员尤其要注意。
