import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileUp, Upload, X } from 'lucide-react';
import type { WorkflowDefinition } from '../../shared/types';
import {
  applyMemberMap,
  guessMember,
  memberRefs,
  parseWorkflowImport,
  type MemberOption,
} from '../../shared/workflowImport';
import { useI18n } from '../i18n';

interface Props {
  /** the user's members (model pool + connected agents) */
  members: MemberOption[];
  /** text dropped or pasted on the canvas, to start with */
  initialText?: string;
  initialFileName?: string;
  onImport: (workflow: WorkflowDefinition, open: boolean) => Promise<void>;
  onClose: () => void;
}

/**
 * Import a workflow: paste JSON, drop a file or pick one; see what is wrong if it cannot be used; preview
 * it; map members this machine does not have to the user's own; save it as a new template (never over an
 * existing one) and optionally open it.
 */
export const WorkflowImportModal: React.FC<Props> = ({ members, initialText = '', initialFileName = '', onImport, onClose }) => {
  const { tr } = useI18n();
  const [text, setText] = useState(initialText);
  const [fileName, setFileName] = useState(initialFileName);
  const [name, setName] = useState('');
  const [memberMap, setMemberMap] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const parsed = useMemo(
    () => (text.trim() ? parseWorkflowImport(text, fileName.replace(/\.json$/i, '') || undefined) : null),
    [text, fileName],
  );
  const refs = useMemo(() => (parsed?.ok ? memberRefs(parsed.workflow) : []), [parsed]);
  const memberIds = useMemo(() => new Set(members.map((m) => m.id)), [members]);

  // a new file / text: take its name and guess a stand-in for each member it refers to
  useEffect(() => {
    if (!parsed?.ok) return;
    setName(parsed.workflow.name);
    setMemberMap(Object.fromEntries(refs.map((r) => [r.id, guessMember(r.id, members)])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed]);

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setText(await file.text());
  };

  const submit = async () => {
    if (!parsed?.ok) return;
    setBusy(true);
    setSaveError('');
    try {
      const wf = applyMemberMap({ ...parsed.workflow, name: name.trim() || parsed.workflow.name }, memberMap);
      await onImport(wf, open);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const unknown = refs.filter((r) => !memberIds.has(r.id));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={`modal wf-import-modal ${dragging ? 'is-dragging' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="wf-import-title"
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void readFile(e.dataTransfer.files?.[0]);
        }}
      >
        <div className="modal-header">
          <h2 id="wf-import-title">{tr('导入工作流', 'Import workflow')}</h2>
          <button type="button" className="mini-icon-btn" onClick={onClose} aria-label={tr('关闭', 'Close')}>
            <X size={14} />
          </button>
        </div>

        <div className="modal-body wf-import-body">
          <div className="wf-import-source">
            <textarea
              className="input wf-import-text"
              value={text}
              autoFocus={!initialText}
              spellCheck={false}
              placeholder={tr(
                '把工作流 JSON 粘贴到这里（本应用「导出」的文件，或别人分享的），也可以把 .json 文件拖进这个窗口。',
                'Paste workflow JSON here (exported from this app or shared by someone), or drop a .json file on this window.',
              )}
              onChange={(e) => {
                setText(e.target.value);
                setFileName('');
              }}
            />
            <div className="wf-import-source-row">
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                style={{ display: 'none' }}
                onChange={(e) => {
                  void readFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()}>
                <Upload size={12} />
                <span>{tr('选择文件', 'Choose file')}</span>
              </button>
              {fileName && <span className="wf-import-file">{fileName}</span>}
              <span className="wf-import-hint">
                <FileUp size={12} />
                {tr('支持拖入文件 / 直接粘贴，带 ``` 代码块也行', 'Drop a file or paste; ``` code fences are fine')}
              </span>
            </div>
          </div>

          {parsed && !parsed.ok && (
            <div className="wf-import-error" role="alert">
              <AlertTriangle size={13} />
              <span>{parsed.error}</span>
            </div>
          )}

          {parsed?.ok && (
            <div className="wf-import-preview">
              <label className="wf-import-field">
                <span>{tr('名称', 'Name')}</span>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <div className="wf-import-steps">
                <strong>{tr(`${parsed.workflow.nodes.length} 个步骤`, `${parsed.workflow.nodes.length} steps`)}</strong>
                <span>
                  {parsed.workflow.nodes
                    .slice(0, 10)
                    .map((n) => n.title)
                    .join(' → ')}
                  {parsed.workflow.nodes.length > 10 ? ' …' : ''}
                </span>
              </div>

              {parsed.warnings.length > 0 && (
                <ul className="wf-import-warnings">
                  {parsed.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}

              {refs.length > 0 && (
                <div className="wf-import-members">
                  <div className="wf-import-members-head">
                    <strong>{tr('用到的成员', 'Members it uses')}</strong>
                    <span>
                      {unknown.length > 0
                        ? tr(
                            `其中 ${unknown.length} 个你这里没有：选一个你自己的成员代替，或留给「自动选择」。`,
                            `${unknown.length} of them are not on this machine: pick one of yours, or leave it on Auto.`,
                          )
                        : tr('都能对上你已有的成员。', 'All match your members.')}
                    </span>
                  </div>
                  <table>
                    <tbody>
                      {refs.map((r) => (
                        <tr key={r.id} className={memberIds.has(r.id) ? 'is-known' : 'is-unknown'}>
                          <td>
                            <code>{r.id}</code>
                            <small>{tr(`用于：${r.nodes.join('、')}`, `used by: ${r.nodes.join(', ')}`)}</small>
                          </td>
                          <td>→</td>
                          <td>
                            <select
                              className="select"
                              value={memberMap[r.id] ?? ''}
                              onChange={(e) => setMemberMap((m) => ({ ...m, [r.id]: e.target.value }))}
                            >
                              <option value="">{tr('自动选择模型', 'Auto model')}</option>
                              {members.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.shortName || m.name || m.id}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <label className="wf-import-open">
                <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />
                <span>{tr('导入后在画布上打开', 'Open it on the canvas')}</span>
              </label>
              <p className="wf-import-note">
                {tr(
                  '会存成一个新模板，不覆盖已有模板。打开时，如果当前画布还没存成模板，会先自动备份成一个模板。',
                  'It is saved as a new template and never replaces one. When opening it, an unsaved canvas is backed up as a template first.',
                )}
              </p>
            </div>
          )}

          {saveError && (
            <div className="wf-import-error" role="alert">
              <AlertTriangle size={13} />
              <span>{saveError}</span>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-sm" onClick={onClose}>
            {tr('取消', 'Cancel')}
          </button>
          <button type="button" className="btn btn-sm btn-ink" disabled={!parsed?.ok || busy} onClick={() => void submit()}>
            {busy ? tr('导入中…', 'Importing…') : open ? tr('导入并打开', 'Import & open') : tr('导入为模板', 'Import as template')}
          </button>
        </div>
      </div>
    </div>
  );
};
