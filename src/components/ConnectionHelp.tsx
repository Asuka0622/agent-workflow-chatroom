import React, { useState } from 'react';
import { CheckCircle2, Copy, PlugZap } from 'lucide-react';
import type { ProviderConfig } from '../../shared/types';
import { useI18n } from '../i18n';
import { probeState, type ConnectionIssue, type ProviderProbe } from '../connectionReadiness';

type Dual = [string, string];
type Translate = (zh: string, en: string) => string;
const fixText: Record<ConnectionIssue, { title: Dual; steps: Dual[] }> = {
  network: {
    title: ['网络或服务不可达', 'Network or service unreachable'],
    steps: [['确认服务支持当前网络；本机服务请确认已启动并检查端口。', 'Check service access from this network. For a local service, check that it is running on the expected port.']],
  },
  access: {
    title: ['服务拒绝访问（403）', 'Service denied access (403)'],
    steps: [['检查账号、项目或部署是否允许使用此模型。', 'Check whether the account, project, or deployment permits this model.']],
  },
  auth: {
    title: ['登录或密钥未通过', 'Sign-in or credentials rejected'],
    steps: [['订阅 CLI：在官方客户端或终端完成登录，再刷新模型。', 'Subscription CLI: sign in through the official client or terminal, then refresh models.'],
      ['API：在模型池重新核对密钥、账号和服务地址。不要把密钥发到群聊。', 'API: check the key, account, and endpoint in Model pool. Never paste the key into chat.']],
  },
  quota: {
    title: ['限流或额度不足', 'Rate limited or out of quota'],
    steps: [['到服务商控制台或订阅页核对额度。确认恢复后再重试，避免重复调用。', 'Check quota in the provider dashboard. Retry only after it recovers to avoid repeated calls.']],
  },
  'missing-model': {
    title: ['线路、模型或部署找不到', 'Endpoint, model, or deployment not found'],
    steps: [['保存当前连接，再打开模型目录点「刷新模型」。如果目录不提供型号，用服务商控制台中的准确 ID 或部署名。', 'Save this connection, reopen the catalog, and choose Refresh models. If the catalog does not list the model, use its exact ID or deployment name from the provider console.']],
  },
  'missing-cli': {
    title: ['未检测到本机 CLI', 'Local CLI not found'],
    steps: [['使用模型池给出的官方安装步骤。安装后重开应用并点「检测环境」。', 'Follow the official setup steps in Model pool. Reopen the app after installation, then choose Check environment.']],
  },
  attachment: {
    title: ['附件未能传输', 'Attachment could not be delivered'],
    steps: [['先单独点名发送纯文本。再用这条接入路径支持的格式重传一个非敏感文件；网页和 API 路径应分批发送大附件。', 'Mention the member with text only first. Then retry one non-sensitive file in a supported format; split large batches on Web and API routes.']],
  },
  timeout: {
    title: ['请求超时或已停止', 'Request timed out or stopped'],
    steps: [['检查终端、网页或外部客户端是否在等待登录或确认。确认上一轮已停止后，再发送一条短文本。', 'Check whether the terminal, web page, or external client is waiting for sign-in or approval. Once the previous attempt has stopped, send one short text message.']],
  },
  interrupted: {
    title: ['连接中断或服务重启', 'Connection interrupted or service restarted'],
    steps: [['确认上一轮已结束；如果有写文件操作，先检查改动再决定是否重发。外部客户端需确认扩展或待命已恢复。', 'Confirm the last attempt ended; check any file changes before resending. For external clients, make sure the extension or standby has reconnected.']],
  },
  'unexpected-reply': {
    title: ['未收到预期的 OK', 'Expected OK was not received'],
    steps: [['确认模型支持聊天；从服务商或本机终端核对所选型号，再重试一次。', 'Check that the model supports chat. Confirm the model in the provider console or local terminal, then try once more.']],
  },
  unknown: {
    title: ['本次发送未验证', 'Send not verified'],
    steps: [['核对服务地址、登录状态和模型 ID，再发一条不带附件的测试消息。', 'Check the endpoint, sign-in, and model ID, then send one test message without attachments.']],
  },
};

export const connectionFix = (issue: ConnectionIssue, tr: Translate) => ({
  title: tr(...fixText[issue].title),
  steps: fixText[issue].steps.map((step) => tr(...step)),
});

export type CapabilityRoute = 'cli' | 'api' | 'desktop' | 'web' | 'manual';
const capabilities: Record<CapabilityRoute, Dual> = {
  cli: ['支持文字。能否读取本地附件取决于 CLI、工作区和权限，不代表模型支持识图。', 'Text is supported. Local attachment access depends on the CLI, workspace, and permissions; it does not prove image understanding.'],
  api: ['共享文字摘录。图片或 PDF 原件须由接口和模型同时支持，每批至多 8 个、共 15 MB。无法访问本地文件。', 'Shares text excerpts. Original images and PDFs require endpoint and model support; up to 8 files and 15 MB per batch. No local file access.'],
  desktop: ['普通桌面助理仅能接收文字和可提取文本的附件。原文件请使用豆包桌面工作模式。', 'Standard desktop assistants take text and extractable text attachments. For original files, use Doubao Desktop Work mode.'],
  web: ['可发送文字，原件上传取决于网页会话和模型；每批至多 8 个、共 15 MB。', 'Supports text. Original uploads depend on the page and model; up to 8 files and 15 MB total per batch.'],
  manual: ['先用文字测试。附件要由外部客户端单独读取或上传，登记、桥接目录和待命都不等于已收到文件。', 'Test with text first. The external client must read or upload files separately; registration, a bridge folder, or standby do not prove delivery.'],
};

export function ConnectionGuide({ route }: {route?: CapabilityRoute}) {
  const { tr } = useI18n();
  return (
    <details className="pool-tools">
      <summary>{tr('连接状态与附件说明', 'Connection status and attachments')}</summary>
      <p className="pool-hint">{tr(
        '已发现 = 找到入口或型号；已接入 = 已登记或配置；真实发送验证 = 这条路径收到了回复。',
        'Discovered means a client or model was found. Connected means a member or route was set up. A verified send means a reply came back.',
      )}</p>
      {route && <p className="pool-hint">{tr(...capabilities[route])}</p>}
    </details>
  );
}

export function AttachmentCapability({ route }: {route: CapabilityRoute}) {
  const { tr } = useI18n();
  return <p className="pool-hint">{tr(...capabilities[route])}</p>;
}

export function ConnectionFix({ issue }: { issue: ConnectionIssue }) {
  const { tr } = useI18n();
  const [copied, setCopied] = useState<'ok' | 'failed'>();
  const { title, steps } = connectionFix(issue, tr);
  return (
    <div className="error-diag-card">
      <strong>{title}</strong>
      <ul className="error-diag-steps">{steps.map((step) => <li key={step}>{step}</li>)}</ul>
      <button type="button" className="btn btn-sm" onClick={async () => {
        try {
          await navigator.clipboard.writeText([title, ...steps.map((step, index) => `${index + 1}. ${step}`)].join('\n'));
          setCopied('ok');
        } catch {
          setCopied('failed');
        }
      }}><Copy size={12} /> {tr('复制修复步骤', 'Copy fix steps')}</button>
      <span role="status" className="pool-hint">
        {copied === 'ok' ? tr('已复制', 'Copied') : copied === 'failed' ? tr('复制失败，请手动选中步骤。', 'Could not copy. Select the steps manually.') : ''}
      </span>
    </div>
  );
}

export function ProviderVerification({
  provider, probe, disabled, onTest,
}: { provider: ProviderConfig; probe?: ProviderProbe; disabled?: boolean; onTest: () => void }) {
  const { tr } = useI18n();
  const state = probeState(provider, probe);
  const costHint = React.useId();
  const pending = Boolean(probe && !probe.result);
  return (
    <div className="invite-step-box">
      <div id={costHint} className="pool-hint">
        {tr('测试只发送「请只回复 OK」，不发会话或附件。会真实调用一次，可能消耗额度或产生费用。',
          'The test sends only “reply OK,” not chat history or attachments. It makes one real call, which may use quota or incur a charge.')}
      </div>
      <div className="invite-primary-action-row">
        <span role="status" aria-live="polite" className={state === 'verified' ? 'health-pill ok' : 'health-pill'}>
          {state === 'verified' ? <><CheckCircle2 size={12} /> {tr('真实文本发送已验证', 'Real text send verified')}
            {probe?.result && Number.isFinite(probe.result.latencyMs) && probe.result.latencyMs >= 0 ? ` · ${(probe.result.latencyMs / 1000).toFixed(1)} s` : ''}</>
            : state === 'stale' ? tr('配置已改动，旧测试失效', 'Configuration changed; test is stale')
            : state === 'testing' ? tr('等待真实回复…', 'Waiting for a real reply…')
            : state === 'failed' ? tr('测试未通过', 'Test did not pass')
            : tr('尚未验证真实发送', 'Real send not verified')}
        </span>
        <button type="button" className="btn btn-sm" aria-describedby={costHint}
          disabled={disabled || pending} onClick={onTest}>
          <PlugZap size={13} /> {pending ? tr('发送中…', 'Sending…') : tr('发送测试消息', 'Send test message')}
        </button>
      </div>
      {state === 'failed' && probe?.result?.issue && <ConnectionFix key={probe.result.issue} issue={probe.result.issue} />}
    </div>
  );
}
