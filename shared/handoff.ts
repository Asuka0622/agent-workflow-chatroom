/**
 * Context control between workflow nodes.
 *
 * A model node with downstream nodes is asked to end its reply with a short "交接摘要" (handoff) section.
 * Downstream nodes then receive, per upstream output:
 *   - full:    the whole output
 *   - summary: the handoff section (or a head + tail cut when there is none)
 *   - auto:    whole output when it is short, otherwise the summary form   (default)
 *   - none:    nothing
 * The code-change block a worktree node appends is always kept, since reviewers need it.
 */
export type HandoffMode = 'auto' | 'full' | 'summary' | 'none';

export const HANDOFF_HEADING = '## 交接摘要';
/** Outputs up to this many characters pass through whole in auto mode (~2k tokens of Chinese). */
export const AUTO_FULL_LIMIT = 6000;
const HEAD_CHARS = 3500;
const TAIL_CHARS = 1500;

export const HANDOFF_INSTRUCTION =
  `\n\n---\n【交接要求】后续还有其他步骤会接着你的结果做。请在回复最后单独加一节「${HANDOFF_HEADING}」，` +
  '用不超过 6 条要点写清：结论、做出的决定、给下一步的待办和注意事项。不要重复正文。';

/** The handoff section of an output, if the model wrote one. */
export function extractHandoff(output: string): string | null {
  const idx = output.lastIndexOf(HANDOFF_HEADING);
  if (idx < 0) return null;
  const section = output.slice(idx + HANDOFF_HEADING.length).trim();
  // stop at the code-change block or the next heading of the same level
  const end = section.search(/\n(?:【代码改动|## )/);
  const body = (end >= 0 ? section.slice(0, end) : section).trim();
  return body || null;
}

function codeChangeBlock(output: string): string {
  const idx = output.lastIndexOf('【代码改动');
  return idx >= 0 ? output.slice(idx).trim() : '';
}

/** What a downstream node receives from one upstream output. */
export function handoffView(output: string, mode: HandoffMode): string {
  const out = (output || '').trim();
  if (!out || mode === 'none') return '';
  if (mode === 'full' || (mode === 'auto' && out.length <= AUTO_FULL_LIMIT)) return out;

  const changes = codeChangeBlock(out);
  const handoff = extractHandoff(out);
  if (handoff) {
    return [`（以下为交接摘要；原文 ${out.length} 字）`, handoff, changes].filter(Boolean).join('\n\n');
  }
  if (out.length <= HEAD_CHARS + TAIL_CHARS) return out;
  const body = changes ? out.slice(0, out.length - changes.length) : out;
  return [
    body.slice(0, HEAD_CHARS).trimEnd(),
    `……（中间省略 ${body.length - HEAD_CHARS - TAIL_CHARS} 字；原文 ${out.length} 字）……`,
    body.slice(-TAIL_CHARS).trimStart(),
    changes,
  ]
    .filter(Boolean)
    .join('\n\n');
}
