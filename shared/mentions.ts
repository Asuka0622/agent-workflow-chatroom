/**
 * Telling a real @mention from an "@" inside something else, such as an email address
 * (help@codex.example) or a domain. Shared by the composer and the server's relay.
 */

/** Characters that can stand right before "@" in an email address's local part. */
const LOCAL_PART = /[A-Za-z0-9._%+-]/;

function boundaryBefore(text: string, at: number): boolean {
  return at === 0 || !LOCAL_PART.test(text[at - 1]);
}

/** Keep model variants such as "-mini", ":14b", and namespace suffixes together. */
function boundaryAfter(text: string, end: number): boolean {
  const next = text[end];
  if (next === undefined) return true;
  if (/[A-Za-z0-9_]/.test(next)) return false;
  if (/[.\-/:]/.test(next) && /[A-Za-z0-9]/.test(text[end + 1] || '')) return false;
  return true;
}

/** Does `text` mention `name` (both compared lower-cased) as "@name"? */
export function hasMention(text: string, name: string): boolean {
  return mentionPositions(text, name).length > 0;
}

export function mentionPositions(text: string, name: string): number[] {
  const hay = text.toLowerCase();
  const needle = `@${name.toLowerCase()}`;
  const found: number[] = [];
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    if (boundaryBefore(hay, i) && boundaryAfter(hay, i + needle.length)) found.push(i);
  }
  return found;
}

/** `text` with every real "@name" replaced by a space (so shorter names do not match inside it). */
export function removeMention(text: string, name: string): string {
  const positions = mentionPositions(text, name);
  if (!positions.length) return text;
  const len = name.length + 1;
  let out = '';
  let last = 0;
  for (const p of positions) {
    out += `${text.slice(last, p)} `;
    last = p + len;
  }
  return out + text.slice(last);
}

/** The words written after a real "@" (lower-cased), for the loose "@deep" → DeepSeek match. */
export function mentionTokens(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/@([^\s@,，。！？!?：；;()（）[\]、]+)/g)) {
    const at = m.index ?? 0;
    if (!boundaryBefore(text, at)) continue;
    const token = m[1].replace(/[.。…:]+$/, '').toLowerCase();
    if (token) out.push(token);
  }
  return out;
}
