import React from 'react';
import { ChevronRight } from 'lucide-react';
import type { ProviderConfig, WorkflowNodeConfig } from '../../shared/types';
import { useI18n } from '../i18n';

function SettingGroup({ title, summary, children }: {
  title: string;
  summary: string;
  children: React.ReactNode;
}) {
  return (
    <details className="cc-setting-group">
      <summary>
        <ChevronRight size={14} aria-hidden="true" />
        <strong>{title}</strong>
        <span title={summary}>{summary}</span>
      </summary>
      <div className="cc-setting-fields">{children}</div>
    </details>
  );
}

type Props = {
  selectedNode: WorkflowNodeConfig;
  providers: ProviderConfig[];
  nodes: WorkflowNodeConfig[];
  onSaveNode: (node: WorkflowNodeConfig) => Promise<boolean>;
  handleRemoveDependency: (targetId: string, depId: string) => Promise<void>;
};

export function NodeAdvancedSettings({ selectedNode, providers, nodes, onSaveNode, handleRemoveDependency }: Props) {
  const { tr } = useI18n();
  const isModel = selectedNode.kind === 'llm';
  const count = selectedNode.dependsOn.length;
  if (!isModel && !count) return null;

  const listId = `cc-models-${selectedNode.id}`;
  const mode = {
    auto: tr('自动', 'Auto'), full: tr('全文', 'Full'),
    summary: tr('仅摘要', 'Summary only'), none: tr('不传递', 'None'),
  }[selectedNode.inputMode || 'auto'];
  const upstream = tr(`${count} 个节点`, `${count} upstream`);
  const retries = selectedNode.retries ?? 1;
  const fallback = providers.find(p => p.id === selectedNode.fallbackProviderId);
  const recovery = [
    retries ? tr(`重试 ${retries} 次`, `${retries} ${retries === 1 ? 'retry' : 'retries'}`) : tr('不重试', 'No retries'),
    selectedNode.downgradeModel && tr('已设降级', 'Downgrade'),
    selectedNode.fallbackProviderId && (fallback?.shortName || tr('备用成员不可用', 'Fallback unavailable')),
  ].filter(Boolean).join(' · ');

  return (
    <div className="cc-setting-groups">
      <SettingGroup title={tr('上游输入', 'Upstream inputs')} summary={isModel ? upstream + ' · ' + mode : upstream}>
        {isModel && (
          <div className="cc-field">
            <label htmlFor="cc-edit-context"
              title={tr(
                '自动：上游输出 6000 字以内原样传，更长的改传它的「交接摘要」（没有摘要就保留开头和结尾）。代码改动清单始终保留。',
                'Auto: outputs up to 6000 chars pass whole; longer ones pass their handoff summary (or head + tail). Code-change lists are always kept.',
              )}
            >
              {tr('前序产出传递方式', 'Upstream Context')}
            </label>
            <select id="cc-edit-context"
              className="select"
              style={{ padding: '5px 8px', fontSize: 12 }}
              value={selectedNode.inputMode || 'auto'}
              onChange={(e) =>
                void onSaveNode({
                  ...selectedNode,
                  inputMode: e.target.value === 'auto' ? undefined : (e.target.value as 'full' | 'summary' | 'none'),
                })
              }
            >
              <option value="auto">{tr('自动（推荐，长输出只传交接摘要）', 'Auto (recommended)')}</option>
              <option value="full">{tr('完整（全文传入，最费 token）', 'Full (most tokens)')}</option>
              <option value="summary">{tr('仅摘要（最省）', 'Summary only (fewest tokens)')}</option>
              <option value="none">{tr('不传（只看需求和自己的提示词）', 'None')}</option>
            </select>
          </div>
        )}
        {selectedNode.dependsOn && selectedNode.dependsOn.length > 0 && (
          <div className="cc-field">
            <label>{tr('上游依赖（点击 × 断开）', 'Upstream Dependencies (click × to unlink)')}</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {selectedNode.dependsOn.map((depId) => {
                const depNode = nodes.find((n) => n.id === depId);
                return (
                  <span key={depId} className="cc-dep-pill">
                    <span>{depNode?.title || depId}</span>
                    <button
                      type="button"
                      aria-label={tr(`断开与${depNode?.title || depId}的连接`, `Disconnect ${depNode?.title || depId}`)}
                      onClick={() => void handleRemoveDependency(selectedNode.id, depId)}
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </SettingGroup>
      {isModel && <>
        <SettingGroup title={tr('重试与备用模型', 'Retries & fallback')} summary={recovery}>
          <div className="grid-2" style={{ marginBottom: 10 }}>
            <div className="cc-field" style={{ marginBottom: 0 }}>
              <label htmlFor="cc-edit-retries" title={tr('超时、断网、进程崩溃这类临时失败会自动重试，间隔 5s / 15s / 30s', 'Timeouts, network errors and crashes are retried after 5s / 15s / 30s')}>
                {tr('失败自动重试', 'Auto Retry')}
              </label>
              <select id="cc-edit-retries"
                className="select"
                style={{ padding: '5px 8px', fontSize: 12 }}
                value={String(selectedNode.retries ?? 1)}
                onChange={(e) => void onSaveNode({ ...selectedNode, retries: Number(e.target.value) })}
              >
                <option value="0">{tr('不重试', 'Off')}</option>
                <option value="1">{tr('1 次（默认）', '1 (default)')}</option>
                <option value="2">{tr('2 次', '2')}</option>
                <option value="3">{tr('3 次', '3')}</option>
              </select>
            </div>
            <div className="cc-field" style={{ marginBottom: 0 }}>
              <label htmlFor="cc-edit-fallback" title={tr('主模型额度用完、被限流或无法运行时，自动换成这个模型', 'Used when the main model is out of quota, rate-limited or cannot run')}>
                {tr('备用模型', 'Fallback Model')}
              </label>
              <select id="cc-edit-fallback"
                className="select"
                style={{ padding: '5px 8px', fontSize: 12 }}
                value={selectedNode.fallbackProviderId || ''}
                onChange={(e) =>
                  void onSaveNode({ ...selectedNode, fallbackProviderId: e.target.value || undefined })
                }
              >
                <option value="">{tr('不设置', 'None')}</option>
                {providers
                  .filter((p) => p.id !== selectedNode.providerId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.shortName}
                    </option>
                  ))}
              </select>
            </div>
          </div>
          <div className="cc-field">
            <label htmlFor="cc-edit-downgrade"
              title={tr(
                '主模型被限流或额度不够时，先降到同一订阅里的这个模型（比如 opus → sonnet），还不行再换「备用模型」。',
                'On rate limit / quota, first drop to this model of the same subscription, then the fallback member.',
              )}
            >
              {tr('同订阅降级到', 'Downgrade within subscription')}
            </label>
            <input id="cc-edit-downgrade"
              className="input"
              list={listId}
              style={{ padding: '5px 8px', fontSize: 12 }}
              placeholder={tr('不降级', 'none')}
              defaultValue={selectedNode.downgradeModel || ''}
              key={`d-${selectedNode.id}-${selectedNode.downgradeModel || ''}`}
              onBlur={(e) => {
                const v = e.target.value.trim() || undefined;
                if (v !== selectedNode.downgradeModel) void onSaveNode({ ...selectedNode, downgradeModel: v });
              }}
            />
          </div>
        </SettingGroup>
        <SettingGroup title={tr('代码工作区', 'Code workspace')}
          summary={selectedNode.codeEdits ? tr('允许独立修改', 'Edits enabled') : tr('未启用', 'Off')}>
          <label className="cc-wt-toggle">
            <input
              type="checkbox"
              checked={Boolean(selectedNode.codeEdits)}
              onChange={(e) => void onSaveNode({ ...selectedNode, codeEdits: e.target.checked })}
            />
            <span>
              <strong>{tr('在独立 git 工作区里改代码', 'Edit code in its own git worktree')}</strong>
              <small>
                {tr(
                  '这个节点会在单独的分支和文件夹里直接改文件，并行节点互不覆盖；你的仓库不受影响，看过差异再决定合并或丢弃。仅本地命令行模型（Claude / Codex / Gemini CLI）可用。',
                  'The node edits files on its own branch and folder, so parallel nodes never collide. Your repo is untouched until you review the diff and merge. Local CLI models only (Claude / Codex / Gemini CLI).',
                )}
              </small>
            </span>
          </label>
        </SettingGroup>
      </>}
    </div>
  );
}
