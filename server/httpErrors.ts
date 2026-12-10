/** An error whose message and status code are both safe to show the caller. */
export class HttpError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = 'HttpError';
  }
}

const isBadInputError = (err: unknown) =>
  err instanceof TypeError || err instanceof RangeError || err instanceof ReferenceError;

function numericStatus(err: unknown): number | undefined {
  const holder = err as { status?: unknown; statusCode?: unknown } | null | undefined;
  const status = holder?.status ?? holder?.statusCode;
  return typeof status === 'number' && status >= 400 && status <= 599 ? status : undefined;
}

/**
 * A message that is safe to show the caller: internal TypeErrors ("x.trim is not a function"),
 * "Cannot read properties of undefined" and similar never leak out.
 */
export function publicErrorMessage(err: unknown): string {
  if (err instanceof HttpError) return err.message;
  if (err instanceof SyntaxError) return '请求体不是合法的 JSON';
  if (isBadInputError(err)) return '请求参数类型不正确';
  if (numericStatus(err) === 413) return '请求体超过大小限制';
  return err instanceof Error ? err.message : String(err);
}

/** Status for a caught error: an explicit HttpError / body-parser status wins, bad input types are 400. */
export function errorStatus(err: unknown, fallback = 400): number {
  if (err instanceof HttpError) return err.status;
  if (isBadInputError(err)) return 400;
  return numericStatus(err) ?? fallback;
}

const INTERNAL_TEXT =
  /is not a function|Cannot read properties|is not defined|undefined is not|at Object\.|at Module\.|node:internal/;

/** Hides internal JS error text that a helper may carry inside an otherwise successful 200 body. */
export function safeMessage(text: unknown): string {
  const value = typeof text === 'string' ? text : String(text ?? '');
  return INTERNAL_TEXT.test(value) ? '请求参数类型不正确' : value;
}
