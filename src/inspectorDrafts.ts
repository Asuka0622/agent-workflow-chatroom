import type { WorkflowNodeConfig } from '../shared/types';

type Field = 'title' | 'subtitle' | 'promptTemplate' | 'shellCommand' | 'conditionPattern'
  | 'filePaths' | 'targetFilePath' | 'httpUrl' | 'httpHeaders' | 'httpBody';
export type TextDraft = Partial<Record<Field, string>>;
export type Drafts = Map<string, TextDraft>;

export function readText(node: WorkflowNodeConfig | null, field: Field) {
  return node?.[field] || (field === 'conditionPattern' ? 'PASS' : '');
}

export function changeText(drafts: Drafts, node: WorkflowNodeConfig, field: Field,
  input: string | ((current: string) => string)) {
  const patch = { ...drafts.get(node.id) };
  const base = readText(node, field);
  const value = typeof input === 'function' ? input(patch[field] ?? base) : input;
  if (value === base) delete patch[field];
  else patch[field] = value;
  return replace(drafts, node.id, patch);
}

function replace(drafts: Drafts, id: string, patch: TextDraft) {
  const next = new Map(drafts);
  if (Object.keys(patch).length) next.set(id, patch);
  else next.delete(id);
  return next;
}

// Only acknowledge the exact fields sent. Later typing belongs to the next save.
export function acknowledge(drafts: Drafts, id: string, sent: TextDraft) {
  const patch = { ...drafts.get(id) };
  for (const key of Object.keys(sent) as Field[]) {
    if (patch[key] === sent[key]) delete patch[key];
  }
  return replace(drafts, id, patch);
}
