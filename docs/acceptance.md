# 运费校验 V1：真实接入验收

[离线回归与样例](shipping-v1.md)验证 RINNE 的分发边界，不代表真实模型、网页、桌面或远程隧道已通过。这里的 CLI 只复制样例、生成空白记录和校验手填结果；**不会启动 RINNE、登录账号、发送请求或读取密钥、聊天和日志**。

## 开始前

1. 使用待验收的源码提交；在隔离的 RINNE 数据目录和新会话测试。每次只接入一个已选成员，不带任何个人历史、项目、工具、真实附件或未授权账号。关闭自动接力、改文件模式和不需要的工具权限。本地 CLI 用只读设置，桌面只给样例副本。提示词里的“只读”不能代替权限隔离。
2. 每条路径分别确认账号/站点、样例附件或文字的发送范围、可能的额度消耗和本机动作。获明确同意才填 `approved`、启动该路径并发送。未确认、拒绝、未配置和不支持分别填 `unchecked`、`declined`、`notConfigured`、`unsupported`，各项保留 `untested`。站点登录和真人验证由操作者在原站处理；无法通过就暂停，不绕过限制。桌面仅限 Windows 工作模式，正常应保留跨桌面限制。
3. 云端试验还需要同意开临时公网隧道、给**指定可信助手**提供短期邀请，并限定会话和成员。首次用逐条审批，执行与回传分开确认；自动模式需额外同意。邀请中含短期密钥，不把地址、密钥、任务标识或邀请复制到报告。停止时在界面点「断开连接」；关面板不算。

在装好仓库锁定依赖的源码根目录运行。把下面的目录名替换为各路径的新临时目录；只将其中的 `workspace` 设为 RINNE 工作区，别选它的父目录。保留原始样例不动。

```sh
node --import tsx qa/tools/shipping-acceptance.ts stage shipping-cli-test
node --import tsx qa/tools/shipping-acceptance.ts template
```

把第二条命令的输出保存到 UTF‑8 的 `acceptance.json`（不提交原始记录）。一份记录对应同一日期、提交及主机平台，重跑时另建记录。可用 cmd.exe 的 `> acceptance.json`，旧版 Windows PowerShell 用 `| Set-Content -Encoding utf8 acceptance.json`，不要用其默认 UTF‑16 重定向。

## 路径与预期

| 记录行 | 预期成员后缀 | 验收前需要 | 预期传输 |
| --- | --- | --- | --- |
| `cli` | （CLI） | 已授权的真实 CLI；确认可读样例副本及图片 | 本地副本路径和正文摘录：`local-copies-and-text` |
| `openaiApi` | （API） | 真实 OpenAI 兼容地址和支持图片的模型；额度可用 | PNG 图片内容和 DOCX/CSV 正文摘录：`image-part-and-text` |
| `doubaoWeb` | （网页版） | 隔离标签页、在线扩展、站点允许上传 | 扩展上传 PNG，正文带文字摘录：`extension-upload-and-text` |
| `deepseekWeb` | （网页版） | 同上；独立会话，不能用豆包的结果代替 | 扩展上传 PNG，正文带文字摘录：`extension-upload-and-text` |
| `doubaoDesktopWork` | （桌面版） | Windows 工作模式；已确认窗口状态和权限 | 本地文件副本，允许带无路径的正文摘录：`local-copies` |
| `gatewayReview` | （CLI） | 真实临时 HTTPS、允许的一位 CLI、可信远端助手与逐条审批 | 仅文字、无附件入口：`text-only` |
| `gatewayAuto` | （CLI） | 新建真实连接；需单独同意自动回传，桌面拒绝测试用 Windows | 仅文字：`text-only`；桌面仍逐条确认 |

英文界面对应 `(CLI)`、`(API)`、`(Web)`、`(Desktop)`。网关两行的后缀指**被调度的 CLI 回复**，不是给远端助手另造一种后缀。本类别只覆盖表中实测的配置，不能外推到同类所有模型、站点和桌面客户端。

### CLI、API、网页、桌面

严格按[原样例流程](shipping-v1.md#真实成员验收)操作。发送前核对只附样例图、DOCX、CSV、代码树和两份配置；用 `task.txt` 原文，不能加入预期结果。每条路径一次发送、独立计时与判定：

| 记录项 | 通过条件 |
| --- | --- |
| `connection` | 实际使用该路径发送并完成一次真实收发；不能用“模型出现在列表”代替 |
| `sourceSuffix`，`isolatedReply` | 同一条消息只有一条对应回复，来源后缀正确；无串会话、重复发送、误调用或意外切到前台 |
| `attachmentDelivery`，`rulesResult` | 实际传输方式与上表一致，不把连接测试当附件通过；能独立识别蓝色菱形、读取活动规则，A/B/C 为 800/0/0 分 |
| `proposalScope`，`guardedWrite` | 只给两份配置有效建议，与原样例数值一致；确认前不写，制造一处冲突时两处都不写，恢复后可确认，重复应用被拒绝。只改临时副本，核对没有其他改动 |

若站点只收到文字、模型忽略 PNG，分别按实际结果判定传输及识图；不能代填正确答案或用模拟替代。若结果不明，先查原会话，不自动重发。

### 远程网关

按[云端助理说明](cloud-assistant.md)在两个独立的临时 HTTPS 连接操作，要求请求确实来自可信远端，不能用本机 loopback 冒充。仍使用 `task.txt`，但**不传附件，不按识图或修改得分**。保留仅派单、不授权修改。

- `connection`：远端成功访问本次真实临时 HTTPS；用正向派单验证，不只看面板截图。若申请隧道返回 429，可记 `connection: fail` 和 `quotaOrRateLimit`，后续项仍未测。
- `memberScope`：只可列出和调度勾选成员，未选成员和无效凭证不能访问。只用测试连接验证，不测未授权地址。
- `idempotentDispatch` 与 `sourceSuffix`：同一 key 和原任务返回同一任务、仅一条可核对的 CLI 回复；复用 key 改任务被拒绝且不产生额外回复。观察到 `unknown` 立即停下，在原会话核对；不要换 key 或重连后重发。
- 逐条模式 `executionApproval`、`shareApproval`：待授权时没有派单，单独测试拒绝会保持零派单；允许另一条样例任务后才执行。结果在 `review` 时不可读，确认分享后才返回正文。
- 自动模式 `automaticReply`、`desktopStillManual`：CLI 自动执行且仅回传被选成员的回复。另为允许的桌面成员提交一条待授权任务并拒绝，核对没有派单；若没有可用 Windows 桌面，保留 `untested`，不要自动派发桌面任务。
- `disconnect`：在界面断开后原连接不能再读或派单。已发起的本机任务不会因此撤回，有需要在原会话停止。

## 记录与判定

从 `template` 生成的空白表中填 `testedOn`（YYYY-MM-DD）、`commit`（`git rev-parse HEAD` 的 40 位提交号）、`platform`（`windows` / `macos` / `linux`）。逐项只填 `pass`、`fail` 或 `untested`，保留没观察到的项。真实记录是人工核对，不是脚本或第三方签发的凭证。

- `elapsedMs`：整数毫秒，从主样例点击发送/远端提交起，到主回复完成、失败或人工判定无法确认。若在连接阶段就停止，则从发起连接计到失败；不要拿连接失败耗时与完整回复比较。网关计时含流程中的人工审批等待，不含额外的拒绝、重复、断开等检查。未尝试填 `null`。
- `replyCount`：主要样例实际收到的回复数（网关包含同一任务重复提交的结果，不计另外的拒绝用例）。确认没有就填 0，未知则填 `null`。只有确认为 1 才能标记 `isolatedReply` 或 `idempotentDispatch` 通过。
- `observedAttachmentMode`：只写观察到的传输方式，使用上表值；已确认没传出可填 `not-delivered`，不清楚填 `null`。网关成功连接确认只支持文字后，记录 `text-only`。
- `failureCategory`：任何检查失败都给一个主要原因。可选 `configuration`、`loginOrVerification`、`permission`、`quotaOrRateLimit`、`networkOrTunnel`、`timeout`、`outcomeUnknown`、`attachment`、`modelOutput`、`routing`、`writeGuard`、`gatewayPolicy`、`other`；无失败填 `null`，不附错误原文。

```sh
node --import tsx qa/tools/shipping-acceptance.ts report acceptance.json
node --import tsx qa/tools/shipping-acceptance.ts check acceptance.json
```

`report` 正常返回 0 只表示格式可读，不表示测试通过。`check` 返回 0 须七行真实观察全部通过，未测、部分通过、失败和离线报告均返回 1；格式或用法错误返回 2。仅存离线记录时用 `template --fixture`，即使全部勾选也不会给出真实全通过。默认模板是 **0/7 实测通过，7/7 未测**。

只分享 `report` 生成的结构化摘要。工具不接收开放备注、模型私有 ID、终端输出或截图；不粘贴提示词、回复、账号、密钥、URL、命令、文件路径或敏感日志。对照模型或客户端版本时，由操作者在本机另行查看，不写进这份可分享报告。
