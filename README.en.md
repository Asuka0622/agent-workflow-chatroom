# RINNE RELAY · Local multi-agent chat and visual workflows

[简体中文](README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

Use Node.js 24 LTS (minimum 22.12.0). The browser-based source build runs on Windows or Linux. Windows desktop packages, desktop automation and temporary cloud connections target Windows x64. Run these commands or double-click `start.bat` on Windows.

```sh
git clone https://github.com/Asuka0622/agent-workflow-chatroom.git
cd agent-workflow-chatroom
npm run start:fast
```

The launcher installs locked dependencies, rebuilds if the source has changed, and opens [127.0.0.1:4310](http://127.0.0.1:4310/) once the correct local server is ready. Use `npm run start:fast -- --status` for read-only startup diagnostics.

Open **Add member** and choose a CLI, an API, a browser session or a desktop client. Check the source beside each name. Use a direct mention to test one member, then try parallel discussion or a sequential review. CodeBuddy reads model options from the CLI. Doubao Work can show a cached list.

Choose files from the workspace, inspect proposed edits and check the diff before applying. File and image support varies by adapter. Brief replies extract sentences and can miss table rows. Expand the original before deciding.

The local service defaults to loopback. A real provider may receive prompts, history and selected files. Cloud Assistant is an optional Windows x64 preview. Start with per-task approval. HTTPS provisioning returned 429 during testing, so live Muse and Dot dispatch remains unverified. Self-hosted relay deployment is planned.

## Commands and documentation

```sh
npm ci
npm run verify
```

`npm test` runs the offline suite. The full gate also checks types, rebuilds the app, and checks the production HTTP entry and deferred assets. It does not count as Windows desktop or live provider acceptance.

[使用指南](docs/USAGE.md) · [Cloud Assistant](docs/cloud-assistant.md) · [Roadmap](docs/ROADMAP.md) · [Shipping V1](docs/shipping-v1.md)

[Builds and release readiness](docs/RELEASE.md) (Chinese)
