# 生产浏览器冒烟验收（离线）

这是可重复的 **真实 Chromium + 生产构建 + 本机假模型** 验收，不是在线模型通路验收。
运行时只使用新建的临时目录、随机回环端口和固定合成文本。生产应用不读取已有房间或 API 密钥。

## 运行

```sh
npm ci
npm run build
npm ci --prefix qa/browser --ignore-scripts
npm run test:browser:install
npm run test:browser
```

`qa/browser/package-lock.json` 单独锁定 Playwright，安装命令只下载该版本配套的 Chromium Headless Shell（及其运行资源）。浏览器工具不属于应用依赖，`npm ci`、`npm run verify` 和桌面打包不会安装它们。首次安装需要网络，已安装的浏览器验收只用本机回环接口。

GitHub Actions 的 Linux CI 在 `npm run verify` 通过后执行相同两项浏览器用例，并用 `npm run test:browser:install -- --with-deps` 准备 Ubuntu 系统依赖。自行执行 `--with-deps` 可能需要系统安装权限。Windows CI 保留源码、离线测试、构建和生产 HTTP 验收，不运行这一浏览器门禁。

网络限制下，可给 `RINNE_CHROMIUM_PATH` 指定本机已有 Chromium 可执行文件。需要单独调试时，`RINNE_PLAYWRIGHT_MODULE` 可指定外部 Playwright 的绝对入口（如 `/some/qa-tools/node_modules/playwright/index.mjs`）。这些覆盖项不是 CI 锁定的软件组合；重新跑标准门禁前应清除它们。PowerShell 设置示例：`$env:RINNE_CHROMIUM_PATH = 'C:\qa\chrome.exe'`。

生产产物缺失或过期、浏览器依赖缺失、浏览器启动失败，都会令命令失败，不会记为通过或跳过。运行后销毁浏览器和临时数据。

## 验收范围

- 首屏真实渲染，画布未提前加载；打开、关闭画布并确认图节点已渲染。
- 走消息输入框和实际确认弹窗：取消时保留草稿且不请求模型，确认后真实 HTTP 链路只调用本机假模型。
- 同一房间正常回复和故意触发的上游 503；用新房间恢复发送。两个会话重命名、切换和刷新后仍互相隔离。
- 打开模型池并查看 API 配置，验证窄屏下输入框可见、页面无横向溢出。
- 在 4,001 条消息组成的 4,000 组历史中验证首屏和翻页的 DOM 上限、阅读锚点、搜索和收藏。
- 拦截所有浏览器外部请求，拒绝生产服务中的非假模型 `fetch`；浏览器脚本、控制台和异常 HTTP 请求导致验收失败。

本脚本不启动 Electron，不验证 Windows 打包、在线厂商凭据或云中继。真实接入走[独立验收流程](acceptance.md)。
