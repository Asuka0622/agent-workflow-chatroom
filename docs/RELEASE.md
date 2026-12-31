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
- 生成文件不等于可发布。当前命令不上传、不发布、不签名，也不作正式发行验收断言。

## 发布前逐项验证

1. **明确授权范围。** 仓库根目录目前没有项目级 `LICENSE`。由项目所有者确认授权目标、源码与素材权利范围，再决定是否加入相应许可证及第三方声明。第三方模型目录中的许可证不适用于整个项目。
2. **从固定提交重建。** 在干净检出上运行 `npm ci`、`npm run typecheck`、`npm run build`、`npm test` 和 `npm run test:shipping`；记录 Git 提交、Node.js 版本、平台与未通过/跳过项。
3. **用新用户验证。** 不使用开发者既有会话或账号。在全新的 Windows x64 账户里测试双击启动、端口冲突、默认数据目录、退出、再次启动、升级和备份恢复；为所声称支持的桌面适配器另行进行真机验收。
4. **区分模拟和真实连接。** 同一份 [运费校验 V1](shipping-v1.md) 分别记录离线回归和真实接入结果。未经真机验证的桌面自动化、第三方模型及公网派单不列为发行通过。
5. **检查产物并交付。** 记录文件列表与 SHA-256 校验值，说明是否包含模型、是否签名，确认归档无密钥、聊天数据、测试日志或本机路径。需要时由所有者批准版本号、标签、签名和发布操作。
