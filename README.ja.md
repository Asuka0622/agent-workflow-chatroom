# RINNE RELAY · ローカルの AI グループチャットとワークフロー

[简体中文](README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

Windows x64 と Node.js 24 を推奨します。以下のコマンドを実行するか、Windows で `start.bat` を開きます。

```sh
git clone https://github.com/Asuka0622/agent-workflow-chatroom.git
cd agent-workflow-chatroom
npm run start:fast
```

[127.0.0.1:4310](http://127.0.0.1:4310/)

メンバー追加画面で CLI、API、ウェブ版、デスクトップ版を選びます。名前の横の接続元を確認し、まず一人を @ で指名してください。複数人での並行回答や順番に沿ったレビューも可能です。CodeBuddy は CLI の設定候補を読み込みます。豆包の作業モードでは前回の同期結果が表示される場合があります。

作業フォルダーから資料を選び、変更案と差分を確認してから適用できます。画像や添付ファイルの対応範囲は接続先によって異なります。抜粋には表の内容が含まれない場合があります。重要な判断には全文を確認してください。

主サービスの既定の接続先はローカルです。実際のモデルには入力、履歴、ファイルが送信される場合があります。クラウドアシスタントは Windows x64 向けの試験機能です。最初は個別承認を推奨します。公開 URL の取得時に 429 が発生し、Muse と Dot の実機連携は未検証です。自前の中継サーバーは計画段階です。

## コマンドと資料

```sh
npm run typecheck
npm run build
npm run test:shipping
npm test
```

[使用指南](docs/USAGE.md) · [Cloud Assistant](docs/cloud-assistant.md) · [Roadmap](docs/ROADMAP.md) · [Shipping V1](docs/shipping-v1.md)
