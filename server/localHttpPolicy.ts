// Browser policy for the local control plane (not authentication for native clients).
const authorityPattern = /^([a-z\d.-]+|\[[a-f\d:.]+\])(?::(\d{1,5}))?$/i;

export function localAuthority(raw: string | undefined, allowed: ReadonlySet<string>): string | null {
  if (!raw) return null;
  const match = authorityPattern.exec(raw);
  if (!match || (match[2] && Number(match[2]) === 0)) return null;
  if (!allowed.has(match[1].toLowerCase()) && !allowed.has(raw.toLowerCase())) return null;
  try {
    const url = new URL('http://' + raw);
    return url.host;
  } catch {
    return null;
  }
}

type BrowserContext = {
  origin?: string;
  fetchSite?: string;
  authority: string;
  protocol: string;
  path: string;
  method: string;
};

export function localBrowserAllowed({ origin, fetchSite, authority, protocol, path, method }: BrowserContext): boolean {
  // Browser metadata is absent on native CLI/MCP clients. These control endpoints
  // stay loopback-only; their route-specific authentication/consent is unchanged.
  if (origin === undefined) return fetchSite === undefined || fetchSite === 'same-origin' || fetchSite === 'none';
  if (origin === protocol + '://' + authority) {
    return fetchSite === undefined || fetchSite === 'same-origin' || fetchSite === 'none';
  }
  // The two bundled Chromium extension workers have a distinct browser origin
  // and authenticate using pairing / room credentials at these routes only.
  return method === 'POST' &&
    /^\/api\/(?:deepseek|doubao)\/extension\/?$/.test(path) &&
    /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
}

// Diagnostics must never include raw request URLs, headers, bodies or thrown
// errors. All may contain workspace content or credentials. Match templates are
// application constants (not resolved parameters or requested path segments).
export function serverFailureLog(method: string, route: unknown, status: number, incident: string): string {
  const template = typeof route === 'string' && route.startsWith('/') ? route : '(middleware)';
  return `[rinne] ${method} ${template}: HTTP ${status} [${incident}]`;
}
