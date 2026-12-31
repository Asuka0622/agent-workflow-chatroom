# 构建和发布检查

## 源码启动

推荐 Node.js 24 LTS（最低 22.12.0，当前锁文件中的 Electron 工具链要求）。Git 用于克隆和显示提交号，下载的源码归档也可构建。Windows x64 与 Linux 可用于源码网页版。macOS 启动器可尝试，但当前未列为发行验收平台。桌面包、Windows 桌面自动化、临时云连接与网页版的可用范围不同。

```sh
npm run start:fast -- --status          # 只读：版本、依赖、构建状态与监听地址
npm run start:fast                      # 只在需要时按锁文件安装、构建，然后启动
npm run start:fast -- --no-browser       # 在终端启动，不自动打开浏览器
npm run setup                           # 只准备依赖和构建，不启动服务
npm run start:fast -- --install --build # 按锁文件重装、重建；先停止正在运行的服务
```

安装使用 `npm ci`，即使传入 `--install` 也不会重写锁文件。默认遵循本机 npm 注册表设置；只有显式使用 `--cn`（或 `--mirror`）才选择 `npmmirror`，已配置的 npm 注册表环境变量优先。构建使用项目锁定的 TypeScript 和 Vite，不临时从网络下载替代工具。构建状态依据源码、配置、依赖锁文件和主要产物来判断，不只看 `dist/` 是否存在。

只会把当前工作区、当前数据目录的健康响应识别为已启动。端口冲突时停止旧服务或选一个空闲端口，例如 PowerShell 的 `$env:PORT = '4311'`；Linux 可运行 `PORT=4311 npm run start:fast`。每次升级前，用实例实际的数据目录备份历史。`npm start` 直接运行已构建的产物，不检查源码更新。

## Windows 桌面包（可选）

在 Windows x64、x64 Node.js 和系统 .NET Framework C# 编译器可用的机器上运行：

```powershell
npm ci
npm run desktop:dev                  # 本地 Electron 开发，必要时下载运行时
npm run desktop:dir                  # release/win-unpacked/
npm run desktop:build                # release/Multi-Agent-Workflow-Portable.exe
npm run desktop:build -- --with-model # 校验或下载可选的本地提示词模型，随包提供
```

- 普通桌面打包不主动从模型站点下载权重；如果已有 `model.gguf`，会校验后随包带入。制作不含模型的包时，从干净源码检出构建。
- 打包会按需下载固定版本的 `electron-builder`，以及 Electron 或对应打包工具所需的二进制。Electron 的运行时版本来自仓库锁定依赖；不能把外层打包工具的传递依赖、签名时间等理解成逐字节可复现。网络受限时可以显式配置 `ELECTRON_MIRROR` 和 `ELECTRON_BUILDER_BINARIES_MIRROR`。
- 生成文件不等于可发布。当前命令不上传、不发布、不签名，也不作正式发行验收断言。Windows 可执行文件会写入项目版本和图标，不请求提升权限。
- 普通开发者的 `release/` 可能含 `builder-debug.yml` 等调试文件，里面可能有本机绝对路径和用户名。不把整个开发打包目录压缩外发；需要交付时请使用下文独立候选包流程。

## 发布前逐项验证

1. **明确授权范围。** 仓库根目录目前没有项目级 `LICENSE`。由项目所有者确认授权目标、源码与素材权利范围，再决定是否加入相应许可证及第三方声明。第三方模型目录中的许可证不适用于整个项目。
2. **从固定提交重建。** 在干净检出上运行 `npm ci` 和 `npm run verify`；记录 Git 提交、Node.js 版本、平台与未通过/跳过项。运费校验已包含在离线测试中，需要单独回归时可用 `npm run test:shipping`。
3. **用新用户验证。** 不使用开发者既有会话或账号。在全新的 Windows x64 账户里测试双击启动、端口冲突、默认数据目录、退出、再次启动、升级和备份恢复；为所声称支持的桌面适配器另行进行真机验收。
4. **区分模拟和真实连接。** 同一份 [运费校验 V1](shipping-v1.md) 分别记录离线回归和真实接入结果。未经真机验证的桌面自动化、第三方模型及公网派单不列为发行通过。
5. **检查产物并交付。** 记录文件列表与 SHA-256 校验值，说明是否包含模型、是否签名，确认归档无密钥、聊天数据、测试日志或本机路径。需要时由所有者批准版本号、标签、签名和发布操作。

### 验收记录分开写

下表区分每种检查能证明的范围，不代表当前提交已经全部通过。以对应提交和环境的实测结果为准；未执行的项目填「未测」。

| 检查 | 通过能说明什么 | 不代表 |
| --- | --- | --- |
| `npm test` | 运行全部根级 `tests/*.test.ts`、`*.test.tsx`、`*.test.mjs`，包括 React 静态渲染、扩展模拟和运费校验。 | 浏览器交互、桌面应用、真实服务通过。 |
| `npm run verify` | CI 和本地共用：类型检查、离线测试、重新构建、启动生产入口并请求首页和延后加载的资源。 | 浏览器点击和输入已测试，或便携包已生成。 |
| `npm run test:browser` | Linux CI 额外运行的[生产 Chromium 验收](browser-smoke.md)，真实点击、会话隔离、窄屏和长历史；模型为隔离的本机假服务。 | 在线模型、Electron、Windows 实机或公网中继通过。 |
| Windows 便携候选包 | 从指定源码生成并核对候选包与清单；生产 HTTP 检查针对打包时的源码构建产物。 | EXE 已被实际启动、签名或可以正式发布。 |
| Windows 11 真机 / 真实接入 | 记录实际平台、签名、交互现象及真实接入结果。 | 其他系统、模型或网络路径的结果。 |

`npm run test:production` 可单独检查当前构建；产物缺失或过期会报错，不把旧产物算作本次通过。离线测试进程应自然退出，不靠强制退出掩盖未清理的资源。

## 生成可复核的 Windows 便携候选包

普通开发者打包仍使用上节命令。准备候选包时，另用一个全新检出，切到已审阅的完整提交号。以下命令不给现有开发目录做清理，也不覆盖旧候选包；遇到已有文件应换目录。

```powershell
$commit = '<已审阅的 40 位提交号>'
git switch --detach $commit
node scripts/release-verify.mjs preflight $commit
node scripts/release-verify.mjs build $commit
node scripts/release-verify.mjs verify $commit release
```

- `preflight` 只读取 Git，不安装依赖。已修改、未跟踪或被 Git 忽略的文件都会阻止构建；不能把已有 `node_modules`、模型或旧产物带进候选包。
- `build` 只在 Windows x64 + x64 Node.js 运行，从 `npm ci` 开始，类型检查、离线测试、打包和生产 HTTP 检查全部通过后，才核发候选包。检查便携外壳、解包目录中的 x64 主程序和桌面桥接程序，以及非空 `app.asar`；再通过系统 Windows PowerShell 核对外壳和内层主程序的文件版本均为项目版本、签名状态均为 `NotSigned`。它不下载可选模型，不请求代码签名，不上传，也不发布。
- 元数据检查使用 Windows 自带 PowerShell 5.1，并仅在检查子进程中限制模块路径为系统模块；无需改动用户的 PowerShell 配置、环境变量或执行策略。任何检查失败都会停止交付，日志仅提供固定错误类别及可用的退出码（例如 `PS_SECURITY_TYPEDATA`、`PS_TIMEOUT`、`PS_JSON`），不输出模块路径、原始 PowerShell 错误或其他私密信息。
- 候选构建先写入专用临时目录，只把 `Multi-Agent-Workflow-Portable.exe` 与 `package-review.json` 复制到新建的 `release/`，不覆盖已有目录。`builder-debug.yml`、`win-unpacked/` 等不会被复制；构建结束后只清理由本次调用创建的临时目录。
- 清单记录提交号、Git 树、提交内锁文件的 SHA-256、工具链和产物 SHA-256。`verify` 可在 Windows/Linux 用同一提交的检出校对这两个文件，并拒绝混有其他文件的目录；它只读校验，不启动 EXE，也不替代构建时的 Windows 版本和签名检查。清单不是签名或第三方构建证明，也不代表不同运行逐字节相同。

### 可选：GitHub Actions

`Windows package verification` 只手动运行。GitHub 要求[工作流已存在于默认分支](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)，届时选中要验证的分支，填入已审阅的完整提交号。提交号与实际检出不一致时会停止。当前只在开发分支排练时，使用上面的本地命令，不必改默认分支。

默认只运行验证、保留运行日志，不上传文件。只有向项目所有者确认分发范围后，才勾选 `upload_review_artifact`；[拥有仓库读取权限的 GitHub 用户可以下载工作流附件](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts)，公开仓库不应当作私下传文件的地方。附件仅含上述两个文件，设置保留 7 天。工作流不创建标签、Release 或更新源，也不等同于 Windows 11 交互验收。

## Windows 11 x64 真机验收

当前交付方案是自解包的便携 EXE，不是安装器。没有安装/卸载向导，也没有自动下载或安装更新。使用全新的普通测试账户或 Windows 11 x64 虚拟机，不用管理员权限，不导入生产数据，不登录任何模型或云端账户。记录系统版本、提交号、产物哈希、签名状态，以及每项「通过 / 失败 / 未测」。

| 检查 | 操作与通过条件 |
| --- | --- |
| 来源和签名 | 先向可信来源核对完整提交号和清单或 SHA-256。运行 `Get-FileHash -Algorithm SHA256 -LiteralPath .\Multi-Agent-Workflow-Portable.exe`、`Get-AuthenticodeSignature -LiteralPath .\Multi-Agent-Workflow-Portable.exe`。候选包版本应与清单一致，在桌面启动后可从任务管理器定位内层主程序，在 PowerShell 用 `(Get-Item -LiteralPath $exe).VersionInfo.FileVersion` 复核（`$exe` 为内层程序实际路径）。有 SmartScreen/本机策略拦截时记录原提示并停止，不关闭防护。 |
| 首次启动 | 在不装 Node.js/Git 的测试机，从普通的带空格或中文路径双击候选 EXE。窗口正常显示，非白屏，无需配置模型即可新建空白会话。可离线复验，验收过程不调用模型。 |
| 本地服务与数据目录 | 按 F12，在 Console 查看 `location.origin` 和 `await window.desktopApi.getInfo()`。地址应是 `127.0.0.1`，桌面版本与清单一致，`dataDir` 位于当前 Windows 用户的应用数据目录，不在 EXE 或临时解包目录旁。按实际窗口地址访问 `/api/health`，确认 `ok: true`、地址和数据目录一致；备用端口以窗口地址为准。 |
| 端口冲突 | 退出应用，在 PowerShell 用 `$hold = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 4310); $hold.Start()` 暂占端口。重新双击后窗口应使用另一个本机端口，数据目录保持不变；退出后运行 `$hold.Stop()`。 |
| 单实例和退出 | 启动后再双击，前台仍只有原窗口。记录当前本机端口，关闭窗口后确认该实例和端口已退出，再次双击应启动成功，之前创建的测试会话仍在。 |
| 更新与回滚 | 仅使用旧包和新包在同一测试账户验收。关闭旧包，复制整个实际 `dataDir` 作备份，保留校验过的旧 EXE；手动运行新包，确认测试会话保留。回滚时关闭新包，先另存新数据，再用更新前备份恢复旧数据并打开旧包。没有已验证的旧包就标「未测」，不要推断旧版能读取新版数据。Windows 安全存储配置不保证跨账户或跨电脑恢复。 |

源码 CI、Windows 打包校验、真机启动和真实模型/桌面集成测试分别记录。日志和截图不要放入可下载附件，报告中不带用户名、完整本机路径、密钥或真实聊天。没有项目所有者对源码和第三方素材再分发、项目许可证、签名和发布渠道的决定时，只记录候选包验收，不做公开发行。
