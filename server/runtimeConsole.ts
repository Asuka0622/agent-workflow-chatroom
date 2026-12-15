/** Best-effort redaction for common credential forms in a locally displayed runtime trace.
 * This is not permission to collect or share secrets: do not pass prompts, headers, or env here. */
export function runtimeText(text: string, max = 1800): string {
  const safe = text
    .replace(/\u001b\[[0-?]*[ -\/]*[@-~]/g, '')
    .replace(/https?:\/\/[^\s/@]+:[^\s/@]+@/gi, (v) => v.slice(0, v.indexOf('://') + 3) + '[redacted]@')
    .replace(/([?&](?:key|token|secret|api[_-]?key|access_token|password|signature)=)[^&\s"'<>]*/gi, '$1[redacted]')
    .replace(/(\bauthorization\s*[:=]\s*["']?(?:bearer|basic)\s+)[^\s"',;]+/gi, '$1[redacted]')
    .replace(/((?:--[\w-]*?(?:api-key|access-token|token|secret|password)|\b[\w-]*?(?:api[_-]?key|access[_-]?token|token|secret|password))\s*[=:]\s*|--(?:api-key|token|password|secret|access-token)\s+)(?:"[^"]*"|'[^']*'|[^\s"',;&]+)/gi, '$1[redacted]');
  return safe.length > max ? safe.slice(0, max) + '…' : safe;
}
