import React, { useEffect, useState } from 'react';
import { RefreshCw, UserPlus, X } from 'lucide-react';
import { isModelId } from '../../shared/providerModels';
import type { ModelPickerSource, ProviderConfig } from '../../shared/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { catalogStatus, connectionIssue, type CatalogState } from '../connectionReadiness';
import { ConnectionFix } from './ConnectionHelp';

interface Props {
  source: ModelPickerSource;
  onClose: () => void;
  onJoined: (providers: ProviderConfig[], memberIds: string[]) => void;
}

export const ModelPickerModal: React.FC<Props> = (props) =>
  <ModelPicker key={props.source.id} {...props} />;

export function CatalogReadiness({
  result, loading, failed,
}: { result: CatalogState | null; loading: boolean; failed: boolean }) {
  const { tr } = useI18n();
  const status = catalogStatus(loading, failed, result);
  return (
    <p className="codex-models-hint" role="status">
      {status === 'loading' ? tr('正在读取模型目录…', 'Reading the model catalog…')
        : status === 'stale' ? tr('刷新失败。保留上次列表供参考；刷新成功后才能选择。', 'Refresh failed. The previous list is for reference only; refresh successfully before selecting.')
        : status === 'unavailable' ? tr('未取得列表。登录或保存 API 设置后再刷新。', 'No catalog available. Sign in or save your API setup, then refresh.')
        : status === 'fallback' ? tr('目录未返回完整列表。这里只显示可能的候选项；真实发送前请核对。', 'The source did not return a complete catalog. These are candidates only; verify before relying on them.')
        : status === 'manual' ? tr('此连接使用手填型号。请核对服务商给出的模型 ID 或部署名。', 'This connection uses manual model entry. Use the exact model ID or deployment name from your provider.')
        : tr('目录条目不是模型访问或发送成功的证明。换账号、改部署后请刷新。', 'Catalog entries do not prove access or delivery. Refresh after changing accounts or deployments.')}
      {!loading && result && status !== 'fallback' && status !== 'manual' && <> · <time dateTime={new Date(result.fetchedAt).toISOString()}>
        {tr('上次读取：', 'Last read: ')}{new Date(result.fetchedAt).toLocaleTimeString()}
      </time></>}
    </p>
  );
}

const ModelPicker: React.FC<Props> = ({ source, onClose, onJoined }) => {
  const { tr } = useI18n();
  const [result, setResult] = useState<CatalogState | null>(null);
  const [requestFailed, setRequestFailed] = useState(false);
  const [issue, setIssue] = useState<ReturnType<typeof connectionIssue>>();
  const catalog = result?.catalog;
  const [selected, setSelected] = useState<string[]>([]);
  const [manualIds, setManualIds] = useState<string[]>([]);
  const [modelId, setModelId] = useState('');
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [openingLogin,setOpeningLogin]=useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selectionDisabled = loading || requestFailed || saving;

  useEffect(() => {
    const aborter = new AbortController();
    api.getModelCatalog(source.id, aborter.signal).then((result) => {
      if (aborter.signal.aborted) return;
      setResult({ catalog: result, fetchedAt: Date.now() });
      setIssue(undefined);
      const selectable = new Set(result.models.filter((model) => !model.joined).map((model) => model.model));
      setSelected((current) => current.filter((id) => selectable.has(id)));
    }).catch((err: unknown) => {
      if (aborter.signal.aborted) return;
      setRequestFailed(true);
      setSelected([]);
      setIssue(connectionIssue(err instanceof Error ? err.message : ''));
    }).finally(() => {
      if (!aborter.signal.aborted) setLoading(false);
    });
    return () => aborter.abort();
  }, [reload, source.id]);

  const refresh = () => {
    setError('');
    setRequestFailed(false);
    setIssue(undefined);
    setManualIds([]);
    setLoading(true);
    setReload((current) => current + 1);
  };

  const join = async () => {
    if (selectionDisabled || selected.length === 0) return;
    setSaving(true);
    setError('');
    try {
      const { providers, memberIds } = await api.joinModels(source.id, selected);
      onJoined(providers, memberIds);
    } catch (err) {
      setError(tr('未能添加所选模型。刷新列表后重试。', 'Could not add the selected models. Refresh the list and try again.'));
      setIssue(connectionIssue(err instanceof Error ? err.message : ''));
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (!saving) onClose();
  };

  const addManual = () => {
    if (selectionDisabled || !catalog?.allowManual) return;
    const id = modelId.trim();
    if (!isModelId(id)) {
      setError(tr('请输入有效的模型 ID 或部署名称。', 'Enter a valid model ID or deployment name.'));
      return;
    }
    if (catalog.models.some((model) => model.model === id && model.joined)) {
      setError(tr('此模型已经入群。', 'This model has already joined.'));
      return;
    }
    if (!catalog.models.some((model) => model.model === id)) {
      setManualIds((current) => current.includes(id) ? current : [...current, id]);
    }
    setSelected((current) => current.includes(id) ? current : [...current, id]);
    setError('');
    setModelId('');
    setQuery('');
  };
  const models = [...(catalog?.models || []), ...manualIds.map((model) => ({
    model, displayName: model, description: '', isDefault: false, joined: false,
  }))];
  const filter = query.trim().toLowerCase();
  const visibleModels = models.filter((model) =>
    model.model.toLowerCase().includes(filter) || model.displayName.toLowerCase().includes(filter));

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="model-picker-title" onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented) return;
          event.stopPropagation();
          close();
        }}>
        <div className="modal-header">
          <div>
            <h2 id="model-picker-title">{tr(`选择 ${source.label} 模型入群`, `Add ${source.label} models to the chat`)}</h2>
            <p className="codex-models-hint">
              {tr('每个勾选的模型都会成为可单独 @ 的成员。', 'Each selected model becomes a separate @mentionable member.')}
            </p>
          </div>
          <button type="button" autoFocus className="btn btn-sm" disabled={saving} onClick={close} aria-label={tr('关闭', 'Close')}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body" aria-busy={loading}>
          {error && <p className="codex-models-error" role="alert">{error}</p>}
          <CatalogReadiness result={result} loading={loading} failed={requestFailed} />
          {!loading && !requestFailed && catalog?.notice && <p className="codex-models-hint">{catalog.notice}</p>}
          {issue && issue !== 'unknown' && <ConnectionFix key={issue} issue={issue} />}
          {!loading && !requestFailed && source.id.startsWith('api:') && <p className="codex-models-hint">
            {tr('刷新读取已保存连接。草稿地址或密钥需要先在模型池保存。', 'Refresh uses the saved connection. Save endpoint or key edits in Model pool first.')}
          </p>}
          {source.id==='workbuddy'&&!loading&&<div className="client-ops">
            <button type="button" disabled={openingLogin||saving} className="btn btn-sm" onClick={async()=>{
              setOpeningLogin(true);setError('');
              try{await api.launchProviderTerminal('npm.cmd run workbuddy:login','CodeBuddy CLI')}
              catch{setError(tr('未能打开登录终端。请手动使用官方终端登录。', 'Could not open the sign-in terminal. Sign in with the official CLI.'))}
              finally{setOpeningLogin(false)}
            }}>{tr('打开登录终端','Open sign-in terminal')}</button>
            <small>{tr('按终端提示登录，完成后刷新模型','Sign in, then refresh models')}</small>
          </div>}
          {!loading && models.length > 0 && (
            <input className="input" type="search" aria-label={tr('搜索模型', 'Search models')}
              placeholder={tr('搜索模型名称或 ID', 'Search model names or IDs')}
              value={query} onChange={(event) => setQuery(event.target.value)} />
          )}
          {!loading && (visibleModels.length ? (
            <div className="codex-models-list" role="group" aria-labelledby="model-picker-title">
              {visibleModels.map((model) => (
                <label className="codex-models-row" key={model.model}>
                  <input
                    type="checkbox"
                    checked={model.joined || selected.includes(model.model)}
                    disabled={model.joined || selectionDisabled}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelected((current) => checked ? [...current, model.model] : current.filter((id) => id !== model.model));
                    }}
                  />
                  <span className="codex-models-copy">
                    <strong>{model.displayName}</strong>
                    {model.displayName !== model.model && <code>{model.model}</code>}
                    {model.description && <span className="codex-models-hint">{model.description}</span>}
                  </span>
                  {model.joined ? <span className="muted-sm">{tr('已入群', 'Joined')}</span>
                    : model.isDefault && <span className="muted-sm">{tr('默认模型', 'Default')}</span>}
                </label>
              ))}
            </div>
          ) : !requestFailed && !error && (filter || !catalog?.allowManual) && (
            <p className="codex-models-hint">{filter ? tr('没有匹配的模型。', 'No matching models.') : tr('此连接未返回可选模型。', 'This connection returned no selectable models.')}</p>
          ))}
          {!selectionDisabled && catalog?.allowManual && (
            <div className="model-picker-manual">
              <input className="input" aria-label={tr('手填模型 ID', 'Enter model ID')}
                placeholder={tr('模型 ID 或部署名称', 'Model ID or deployment name')}
                value={modelId} disabled={saving} onChange={(event) => setModelId(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) addManual();
                }} />
              <button type="button" className="btn btn-sm" disabled={saving || !modelId.trim()} onClick={addManual}>
                {tr('加入选择', 'Add to selection')}
              </button>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-sm" onClick={refresh} disabled={loading || saving}>
            <RefreshCw size={13} /> {tr('刷新模型', 'Refresh models')}
          </button>
          <button type="button" className="btn btn-ink btn-sm" disabled={selectionDisabled || selected.length === 0} onClick={() => void join()}>
            <UserPlus size={13} />
            {saving ? tr('正在入群…', 'Adding…') : tr(`让所选模型入群（${selected.length}）`, `Add selected (${selected.length})`)}
          </button>
        </div>
      </div>
    </div>
  );
};
