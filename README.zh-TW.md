# RINNE RELAY · 本機多模型聊天室與視覺化工作流程

[简体中文](README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

建議使用 Windows x64 與 Node.js 24。執行以下指令，或在 Windows 雙擊 `start.bat`。

```sh
git clone https://github.com/Asuka0622/agent-workflow-chatroom.git
cd agent-workflow-chatroom
npm run start:fast
```

[127.0.0.1:4310](http://127.0.0.1:4310/)

從「新增成員」選擇 CLI、API、網頁版或桌面版。先核對成員名稱後方的來源，再單獨 @ 測試。多人可自由討論或依序審查。CodeBuddy 的參數來自 CLI，豆包工作模式可能顯示上次同步的清單。

可從工作區選取檔案、預覽修改並核對差異。圖片與附件支援因接入方式而異。精簡回覆可能漏掉表格中的失敗項，做決定前請展開全文。

主服務預設僅監聽本機。實際呼叫模型可能送出提示詞、對話與檔案。雲端助理為 Windows x64 實驗功能，建議先逐項授權。測試時申請臨時網址收到 429，Muse 和 Dot 公網派單尚待驗證。自建中繼仍在規劃。

## 指令與文件

```sh
npm run typecheck
npm run build
npm run test:shipping
npm test
```

[使用指南](docs/USAGE.md) · [Cloud Assistant](docs/cloud-assistant.md) · [Roadmap](docs/ROADMAP.md) · [Shipping V1](docs/shipping-v1.md)
