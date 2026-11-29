import React, { useEffect, useState } from 'react';
import { RefreshCw, UserPlus, X } from 'lucide-react';
import type { CodexCliModel, ProviderConfig } from '../../shared/types';
import { api } from '../api';
import { useI18n } from '../i18n';

interface Props {
  onClose: () => void;
  onJoined: (providers: ProviderConfig[], memberIds: string[]) => void;
}

type CatalogModel = CodexCliModel & { joined: boolean };

export const CodexModelsModal: React.FC<Props> = ({ onClose, onJoined }) => {
  const { tr } = useI18n();
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const aborter = new AbortController();
    api.getCodexModels(aborter.signal).then(({ models: list }) => {
      if (aborter.signal.aborted) return;
      setModels(list);
      const selectable = new Set(list.filter((model) => !model.joined).map((model) => model.model));
      setSelected((current) => current.filter((id) => selectable.has(id)));
    }).catch((err: unknown) => {
      if (aborter.signal.aborted) return;
      setModels([]);
      setSelected([]);
      setError(err instanceof Error ? err.message : String(err));
    }).finally(() => {
      if (!aborter.signal.aborted) setLoading(false);
    });
    return () => aborter.abort();
  }, [reload]);

  const refresh = () => {
    setError('');
    setLoading(true);
    setReload((current) => current + 1);
  };

  const join = async () => {
    setSaving(true);
    setError('');
    try {
      const { providers, memberIds } = await api.joinCodexModels(selected);
      onJoined(providers, memberIds);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (!saving) onClose();
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="codex-models-title" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 id="codex-models-title">{tr('选择 Codex 模型入群', 'Add Codex models to the chat')}</h2>
            <p className="codex-models-hint">
              {tr('从本机 Codex CLI 返回的目录勾选。每个模型都会成为可单独 @ 的成员。', 'Choose from the catalog reported by your local Codex CLI. Each model becomes a separate @mentionable member.')}
            </p>
          </div>
          <button type="button" className="btn btn-sm" disabled={saving} onClick={close} aria-label={tr('关闭', 'Close')}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          {error && <p className="codex-models-error" role="alert">{error}</p>}
          {loading ? (
            <p className="codex-models-hint" role="status">{tr('正在读取 Codex CLI 模型目录…', 'Reading the Codex CLI model catalog…')}</p>
          ) : models.length ? (
            <div className="codex-models-list" role="group" aria-labelledby="codex-models-title">
              {models.map((model) => (
                <label className="codex-models-row" key={model.model}>
                  <input
                    type="checkbox"
                    checked={model.joined || selected.includes(model.model)}
                    disabled={model.joined || saving}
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
          ) : !error && (
            <p className="codex-models-hint">{tr('Codex CLI 未返回可选模型。', 'Codex CLI returned no selectable models.')}</p>
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-sm" onClick={refresh} disabled={loading || saving}>
            <RefreshCw size={13} /> {tr('刷新模型', 'Refresh models')}
          </button>
          <button type="button" className="btn btn-ink btn-sm" disabled={loading || saving || selected.length === 0} onClick={() => void join()}>
            <UserPlus size={13} />
            {saving ? tr('正在入群…', 'Adding…') : tr(`让所选模型入群（${selected.length}）`, `Add selected (${selected.length})`)}
          </button>
        </div>
      </div>
    </div>
  );
};
