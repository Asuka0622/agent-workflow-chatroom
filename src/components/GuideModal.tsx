import React, { useState } from 'react';
import { BookOpen, ShieldCheck, Plug, Coins, Rocket, X } from 'lucide-react';
import { useI18n } from '../i18n';

/**
 * In-app usage guide: getting started, ways to connect models, each platform's rules for
 * subscriptions / CLIs / APIs, and how to stay within them for personal local use.
 * Rules were checked against the vendors' own pages on 2026-11-29; they change, so the
 * table links the sources. Not legal advice.
 */
export type GuideTab = 'start' | 'connect' | 'rules' | 'safe' | 'save';

interface Props {
  initialTab?: GuideTab;
  onClose: () => void;
}

const RULES_CHECKED = '2026-11-29';

type Risk = 'ok' | 'care' | 'high' | 'unknown';

interface PlatformRule {
  name: string;
  how: string;
  allowed: string;
  watch: string;
  advice: string;
  risk: Risk;
  sources: Array<[string, string]>;
}

const RULES: PlatformRule[] = [
  {
    name: 'Anthropic · Claude Code（订阅）',
    how: '模型池成员：claude 命令行',
    allowed: '明确允许：用自己的订阅登录未修改的官方 claude 程序。本应用只启动原版命令行、用你本人的登录。',
    watch: '订阅额度按「普通个人使用」估算；禁止第三方应用提供 Claude 登录、保存或转发订阅凭据（本应用不做这些）。',
    advice: '可以放心点名和跑工作流；别让它整夜无人值守地自动循环。重度自动化改用 Claude API Key。',
    risk: 'ok',
    sources: [['Claude Code 法律与合规', 'https://code.claude.com/docs/en/legal-and-compliance']],
  },
  {
    name: 'OpenAI · Codex（ChatGPT 订阅）',
    how: '模型池成员：codex exec',
    allowed: '官方命令行，codex exec 是文档里的脚本用法；官方帮助页没写对第三方编排的限制。',
    watch: '多人共用一个 ChatGPT 账号违规；服务器 / CI 场景官方建议用 API Key。',
    advice: '个人本地点名使用没问题；高频无人值守改用 OpenAI API Key。',
    risk: 'ok',
    sources: [['在 ChatGPT 套餐中使用 Codex', 'https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan']],
  },
  {
    name: 'Google · Antigravity（agy）',
    how: '模型池成员：agy 命令行',
    allowed: '条款第 6 条：用第三方工具访问 Antigravity 属于违约；未写明 agy -p 能否被其他程序调用。',
    watch: '论坛上类似官方的回复称：把 agy 包装给第三方 agent / MCP 使用不被允许；违规可能同时停用 Antigravity 与 Gemini CLI 账号。',
    advice: '风险最高：不要待命、不要参与自动互聊和工作流，只在你手动 @ 时偶尔用；高频使用请改用 Gemini API Key。',
    risk: 'high',
    sources: [
      ['Antigravity 条款', 'https://antigravity.google/terms'],
      ['论坛：多 agent 编排是否允许', 'https://discuss.ai.google.dev/t/is-orchestrating-the-official-antigravity-cli-from-a-local-multi-agent-coding-application-allowed/181088'],
    ],
  },
  {
    name: 'Google · Gemini CLI / Gemini API',
    how: '模型池成员：gemini 命令行或 Gemini API Key',
    allowed: '借用 Gemini CLI 的登录给第三方软件用，明确禁止；官方团队表示 -p 非交互集成属于支持的用法。第三方 agent 官方推荐用 AI Studio / Vertex 的 API Key。',
    watch: '个人账号的 Gemini Code Assist 已停止支持旧版 gemini 命令行。',
    advice: '在本应用里用 Gemini，首选 Gemini API Key。',
    risk: 'care',
    sources: [
      ['Gemini CLI 条款', 'https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md'],
      ['Gemini CLI 常见问题', 'https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/faq.md'],
    ],
  },
  {
    name: '阿里云百炼 · Coding Plan',
    how: 'Coding Plan 专属 Key（在编程工具里用）',
    allowed: '只能在编程工具里使用（Claude Code、Cursor、Codex、Qwen Code 等）。',
    watch: '明确禁止用于自动化脚本、自建应用后端或任何非交互的批量调用；只限本人使用。违规会暂停订阅或封禁 Key。',
    advice: '不要把 Coding Plan 的 Key 填进本应用的模型池；要在本应用里用千问，请用百炼按量计费的 API Key。',
    risk: 'high',
    sources: [['Coding Plan 概述', 'https://help.aliyun.com/zh/model-studio/coding-plan']],
  },
  {
    name: '智谱 · GLM Coding Plan',
    how: 'Coding Plan Key（在指定工具里用）',
    allowed: '只限官方列出的工具；在列表外调用不走套餐额度。',
    watch: '禁止多人共用；倒卖、中转、套利可能永久封号；违规可能限流或冻结。',
    advice: '本应用不在其列表里：要在这里用 GLM，请用智谱开放平台的按量计费 API Key。',
    risk: 'care',
    sources: [['GLM Coding Plan 概述', 'https://docs.bigmodel.cn/cn/coding-plan/overview']],
  },
  {
    name: 'Kimi Code（会员）',
    how: 'Kimi Code 会员 Key',
    allowed: '可在 Claude Code、Codex、OpenCode 等第三方工具中使用，与会员共用额度。',
    watch: '只限个人交互式使用，脚本批量执行不属于正常使用；禁止转卖、反向代理给他人；篡改客户端标识算违规。',
    advice: '在聊天室里点名提问可以；不要放进无人值守的工作流或待命。重度使用改用 Moonshot 开放平台 API。',
    risk: 'care',
    sources: [['Kimi Code 文档', 'https://www.kimi.com/coding/docs/']],
  },
  {
    name: 'Cursor（订阅）',
    how: '不建议接入本应用',
    allowed: '编辑器外的官方渠道是 cursor-agent 命令行、Agent SDK 和 Cloud Agents API。',
    watch: '自建代理转发订阅不被允许；禁止出租、转卖；可随时暂停服务、不退款。',
    advice: '如需接入，只用官方的 cursor-agent 命令行，并按个人交互的方式使用。',
    risk: 'care',
    sources: [['Cursor 条款', 'https://cursor.com/terms-of-service']],
  },
  {
    name: '各家按量计费 API（DeepSeek / Claude / OpenAI / Gemini / 智谱 / Moonshot 等）',
    how: '模型池成员：API Key',
    allowed: 'API 本来就是给程序调用的：自动化、工作流、并行都属于正常用法。',
    watch: '遵守并发上限（超出返回 429）；不要泄露或共享 Key。',
    advice: '需要高频、无人值守、大规模并行时，首选这一种。',
    risk: 'ok',
    sources: [['DeepSeek 开放平台条款', 'https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html']],
  },
  {
    name: 'WorkBuddy / CodeBuddy',
    how: '外部接入成员（MCP / 待命 / 手动唤醒）',
    allowed: '没找到公开的相关条款。',
    watch: '待命时，每次空返回都要它的模型再跑一轮。',
    advice: '正常点名使用；不需要时停止待命（本应用 4 小时无任务会自动结束待命）。',
    risk: 'unknown',
    sources: [],
  },
];

const RISK_LABEL: Record<Risk, [string, string]> = {
  ok: ['可以放心用', 'OK'],
  care: ['注意用法', 'Careful'],
  high: ['风险高', 'High risk'],
  unknown: ['条款不明', 'Unclear'],
};

export const GuideModal: React.FC<Props> = ({ initialTab = 'start', onClose }) => {
  const { tr } = useI18n();
  const [tab, setTab] = useState<GuideTab>(initialTab);

  const tabs: Array<{ id: GuideTab; icon: React.ReactNode; label: string }> = [
    { id: 'start', icon: <Rocket size={13} />, label: tr('快速上手', 'Getting started') },
    { id: 'connect', icon: <Plug size={13} />, label: tr('接入方式', 'Connecting models') },
    { id: 'rules', icon: <BookOpen size={13} />, label: tr('平台规则', 'Platform rules') },
    { id: 'safe', icon: <ShieldCheck size={13} />, label: tr('安全用法', 'Staying safe') },
    { id: 'save', icon: <Coins size={13} />, label: tr('省额度', 'Saving quota') },
  ];

  return (
    <div className="modal-backdrop guide-backdrop" onClick={onClose}>
      <div className="modal guide-modal" role="dialog" aria-modal="true" aria-labelledby="guide-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 id="guide-title">{tr('使用说明', 'User Guide')}</h2>
          <button type="button" className="mini-icon-btn" onClick={onClose} aria-label={tr('关闭', 'Close')}>
            <X size={14} />
          </button>
        </div>
        <div className="guide-tabs" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={tab === t.id ? 'active' : ''}
              onClick={() => setTab(t.id)}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
        <div className="modal-body guide-body">
          {tab === 'start' && (
            <ol className="guide-steps">
              <li>
                <strong>{tr('配置成员', 'Add members')}</strong>：
                {tr(
                  '左下角「模型池」里添加订阅命令行（Claude / Codex）或 API Key；「邀请模型入群」可以接入外部 agent（桌面应用、MCP）。',
                  'Add subscription CLIs (Claude / Codex) or API keys in the Model Pool; Invite Agent connects external agents (desktop apps, MCP).',
                )}
              </li>
              <li>
                <strong>{tr('开会话、点名', 'Start a room, mention')}</strong>：
                {tr(
                  '新建协作会话，用 @ 点名模型；不点名时默认发给上次和你对话的成员。第一次真实调用付费模型前会弹出确认。',
                  'Create a room and @-mention models; with no mention it goes to whoever answered last. The first paid call asks for confirmation.',
                )}
              </li>
              <li>
                <strong>{tr('互聊', 'Auto-relay')}</strong>：
                {tr(
                  '输入框下的「互聊 N 轮」让模型互相 @ 接力，随时可以停止。',
                  '"Relay N" lets models @-mention each other for N rounds; you can stop any time.',
                )}
              </li>
              <li>
                <strong>{tr('工作流画布', 'Workflow canvas')}</strong>：
                {tr(
                  '右上「画布」编排多步工作流：每个节点可以选成员、模型、思考强度、备用模型、同订阅降级，还能在独立 git 工作区里改代码。先用「演练」免费跑一遍，再正式运行。',
                  'The Canvas builds multi-step workflows: per node pick member, model, effort, fallback, downgrade, and optional isolated git worktrees. Dry-run first for free.',
                )}
              </li>
              <li>
                <strong>{tr('拍板', 'Approvals')}</strong>：
                {tr(
                  '人工拍板节点会暂停它自己这条线，在聊天里拍板通过或打回重议；其他分支照常运行。',
                  'Approval gates pause only their own branch; approve or send back from the chat while other branches keep running.',
                )}
              </li>
              <li>
                <strong>{tr('看用量', 'Watch usage')}</strong>：
                {tr(
                  '点侧栏成员可以看累计消耗（实际 / 估算）和剩余额度（官方实时 / 成员上报 / 手填）。',
                  'Click a member for usage (exact / estimated) and quota left (live / reported / manual).',
                )}
              </li>
            </ol>
          )}

          {tab === 'connect' && (
            <div className="guide-cards">
              <section>
                <h3>{tr('① 订阅命令行（推荐日常使用）', '1. Subscription CLI (everyday)')}</h3>
                <p>
                  {tr(
                    '本应用启动官方原版命令行（claude、codex 等），用你本人的登录，有任务才启动、答完就退出，不待命。适合你在电脑前点名、跑工作流。',
                    'The app launches the official CLI with your own login, only when there is work. Good for interactive use.',
                  )}
                </p>
              </section>
              <section>
                <h3>{tr('② 按量计费 API Key（推荐自动化）', '2. Pay-as-you-go API key (automation)')}</h3>
                <p>
                  {tr(
                    'API 本来就是给程序调用的。需要无人值守、大规模并行、长时间工作流时用这一种，最安全。',
                    'APIs are meant for programs. Use them for unattended, parallel or long-running workflows.',
                  )}
                </p>
              </section>
              <section>
                <h3>{tr('③ 外部 agent（桌面应用 / MCP）', '3. External agents (desktop apps / MCP)')}</h3>
                <p>
                  {tr(
                    '优先「按需拉起」：有任务时执行它的命令行，没有空循环。只能手动操作的桌面应用才用「待命」：等待本身不花钱，但每次空返回，它的模型都要再跑一轮；4 小时没有任务会自动结束待命。',
                    'Prefer on-demand launch. Use standby only for desktop apps: each empty return costs the agent a model turn; standby ends after 4 idle hours.',
                  )}
                </p>
              </section>
            </div>
          )}

          {tab === 'rules' && (
            <>
              <p className="guide-note">
                {tr(
                  `以下根据各家官方页面整理，核对日期 ${RULES_CHECKED}。规则会变，以链接里的原文为准；这不是法律意见。`,
                  `Summarised from each vendor's own pages, checked ${RULES_CHECKED}. Rules change; the linked originals win. Not legal advice.`,
                )}
              </p>
              <div className="guide-rules">
                {RULES.map((r) => (
                  <article key={r.name} className={`guide-rule is-${r.risk}`}>
                    <header>
                      <strong>{r.name}</strong>
                      <span className={`guide-risk is-${r.risk}`}>{tr(RISK_LABEL[r.risk][0], RISK_LABEL[r.risk][1])}</span>
                    </header>
                    <dl>
                      <dt>{tr('接入方式', 'How')}</dt>
                      <dd>{r.how}</dd>
                      <dt>{tr('规定', 'Rule')}</dt>
                      <dd>{r.allowed}</dd>
                      <dt>{tr('注意', 'Watch out')}</dt>
                      <dd>{r.watch}</dd>
                      <dt>{tr('建议', 'Advice')}</dt>
                      <dd>{r.advice}</dd>
                    </dl>
                    {r.sources.length > 0 && (
                      <footer>
                        {r.sources.map(([label, url]) => (
                          <a key={url} href={url} target="_blank" rel="noreferrer">
                            {label}
                          </a>
                        ))}
                      </footer>
                    )}
                  </article>
                ))}
              </div>
            </>
          )}

          {tab === 'safe' && (
            <div className="guide-dos">
              <p className="guide-note">
                {tr(
                  '个人本地使用已经避开了共享、转卖、借用凭据这些红线。剩下要注意的是：是你在用，还是程序在无人值守地自己跑。',
                  'Personal local use already avoids sharing, resale and borrowed credentials. What is left is: are you using it, or is it running unattended?',
                )}
              </p>
              <h3>{tr('推荐', 'Do')}</h3>
              <ul className="is-do">
                <li>{tr('你在电脑前点名、看结果、拍板：这是个人交互式使用，各家都认可。', 'You at the keyboard mentioning, reading, approving: interactive personal use.')}</li>
                <li>{tr('订阅只用官方原版命令行加本人登录（Claude、Codex）。', 'Subscriptions only through the official CLI with your own login.')}</li>
                <li>{tr('高频、无人值守、大规模并行时改用按量计费的 API Key。', 'Use pay-as-you-go API keys for heavy or unattended runs.')}</li>
                <li>{tr('外部 agent 优先按需拉起；不用时停止待命。', 'Prefer on-demand launch for external agents; stop standby when idle.')}</li>
              </ul>
              <h3>{tr('避免', "Don't")}</h3>
              <ul className="is-dont">
                <li>{tr('多人共用账号，或把聊天室开放给别人、用你的订阅替他们干活。', 'Share accounts or open the chatroom to others on your subscription.')}</li>
                <li>{tr('用订阅挂通宵待命、无限轮互聊、无人值守的大工作流。', 'Overnight standby, unlimited relay or unattended big workflows on subscriptions.')}</li>
                <li>{tr('把 Antigravity（agy）接进自动互聊、工作流或待命。', 'Put Antigravity (agy) into auto-relay, workflows or standby.')}</li>
                <li>{tr('把阿里云 / 智谱等编程套餐专属 Key 填进模型池。', "Put coding-plan-only keys (Alibaba / Zhipu) into the Model Pool.")}</li>
                <li>{tr('修改官方命令行、伪造客户端标识、提取或转发登录凭据。', 'Modify official CLIs, fake client identity, or extract / forward login credentials.')}</li>
              </ul>
            </div>
          )}

          {tab === 'save' && (
            <ul className="guide-steps">
              <li>
                <strong>{tr('交接摘要', 'Handoff summaries')}</strong>：
                {tr('节点「前序产出」保持「自动」，长输出只把交接摘要传给下游，能省下大部分 token。', 'Keep upstream context on Auto: long outputs pass only their handoff summary downstream.')}
              </li>
              <li>
                <strong>{tr('按难度分档', 'Tier models')}</strong>：
                {tr('画布「按难度分档」：规划和审查用强模型，实现用中档，检查用便宜模型。', '"Tier Models": strong model for planning / review, mid for building, cheap for checks.')}
              </li>
              <li>
                <strong>{tr('降级与备用', 'Downgrade & fallback')}</strong>：
                {tr('被限流时先降到同订阅的便宜模型，再换别的成员；额度用尽会自动跳过。', 'On rate limits drop to a cheaper model of the same subscription, then another member.')}
              </li>
              <li>
                <strong>{tr('先演练', 'Dry-run first')}</strong>：
                {tr('新工作流先用「演练」免费跑一遍，确认流程再正式运行。', 'Dry-run a new workflow for free before running it for real.')}
              </li>
              <li>
                <strong>{tr('互聊别设无限', 'Bounded relay')}</strong>：
                {tr('互聊轮数设个上限，用订阅的成员尤其要注意。', 'Keep relay rounds bounded, especially for subscription members.')}
              </li>
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
