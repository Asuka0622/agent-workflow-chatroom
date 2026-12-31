# 生产浏览器冒烟验收（离线）

这是可重复的 **真实 Chromium + 生产构建 + 本机假模型** 验收，不是在线模型通路验收。
运行时只使用新建的临时目录、随机回环端口和固定合成文本。生产应用不读取已有房间或 API 密钥。

## 运行

```sh
npm ci
npm run build
# 已安装 Playwright 及对应 Chromium 时：
node --test qa/tools/browser-smoke.mjs
```

Playwright/Chromium 不属于应用运行依赖。若 Playwright 装在仓库外，给
`RINNE_PLAYWRIGHT_MODULE` 指定它的绝对入口路径（如 `/some/qa-tools/node_modules/playwright/index.mjs`）。
若使用已有 Chromium，可用 `RINNE_CHROMIUM_PATH` 指定实际可执行文件。没有该变量时使用该
Playwright 版本安装的 `chromium`；例如执行 `node /some/qa-tools/node_modules/playwright/cli.js install chromium`。
在 PowerShell 中用 `$env:RINNE_PLAYWRIGHT_MODULE = 'C:\qa\node_modules\playwright\index.mjs'` 设置变量。

缺少生产产物、浏览器依赖或浏览器启动失败，都会令命令失败，不会记为通过或跳过。运行后销毁浏览器和临时数据。

## 验收范围

- 首屏真实渲染，画布未提前加载；打开、关闭画布并确认图节点已渲染。
- 走消息输入框和实际确认弹窗：取消时保留草稿且不请求模型，确认后真实 HTTP 链路只调用本机假模型。
- 同一房间正常回复和故意触发的上游 503；用新房间恢复发送。两个会话重命名、切换和刷新后仍互相隔离。
- 打开模型池并查看 API 配置，验证窄屏下输入框可见、页面无横向溢出。
- 拦截所有浏览器外部请求，拒绝生产服务中的非假模型 `fetch`；浏览器脚本、控制台和异常 HTTP 请求导致验收失败。

本脚本不启动 Electron，不验证 Windows 打包、在线厂商凭据或云中继。真实接入走[独立验收流程](acceptance.md)。
