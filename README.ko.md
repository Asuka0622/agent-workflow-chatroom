# RINNE RELAY · 로컬 AI 그룹 채팅과 시각적 워크플로

[简体中文](README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

Windows x64와 Node.js 24를 권장합니다. 다음 명령을 실행하거나 Windows에서 `start.bat`을 여세요.

```sh
git clone https://github.com/Asuka0622/agent-workflow-chatroom.git
cd agent-workflow-chatroom
npm run start:fast
```

[127.0.0.1:4310](http://127.0.0.1:4310/)

멤버 추가 화면에서 CLI, API, 웹 또는 데스크톱 앱을 선택하세요. 이름 옆의 연결 출처를 확인하고 먼저 한 명에게 @로 질문하세요. 여러 멤버가 동시에 답하거나 순서대로 검토할 수도 있습니다. CodeBuddy는 CLI의 설정값을 읽습니다. 더우바오 작업 모드에는 이전 동기화 목록이 보일 수 있습니다.

작업 폴더에서 파일을 선택하고 변경 내용을 비교한 뒤 적용하세요. 이미지와 첨부 파일 지원은 연결 방식에 따라 다릅니다. 요약에 표의 내용이 빠질 수 있으니 결정 전에 원문을 확인하세요.

기본 서비스는 로컬에서 실행됩니다. 모델 호출 시 입력, 대화 기록과 파일이 전송될 수 있습니다. 클라우드 비서는 Windows x64용 실험 기능입니다. 처음에는 건별 승인을 권장합니다. 임시 주소 발급 중 429 오류가 발생해 Muse와 Dot의 실제 원격 작업은 아직 검증하지 못했습니다. 자체 중계 서버는 계획 단계입니다.

## 명령 및 문서

```sh
npm run typecheck
npm run build
npm run test:shipping
npm test
```

[使用指南](docs/USAGE.md) · [Cloud Assistant](docs/cloud-assistant.md) · [Roadmap](docs/ROADMAP.md) · [Shipping V1](docs/shipping-v1.md)
