/**
 * Hardened Dashboard security headers and nonce-based CSP builder (S5.4 / T5.4.1, docs/11-security.md §5).
 */
export function buildDashboardCsp(nonce: string, apiBaseUrl: string): string {
  let apiOrigin = '';
  let wsOrigin = '';
  try {
    const parsed = new URL(apiBaseUrl);
    apiOrigin = parsed.origin;
    wsOrigin = `${parsed.protocol === 'https:' ? 'wss:' : 'ws:'}//${parsed.host}`;
  } catch {
    apiOrigin = '';
    wsOrigin = '';
  }

  const connectSrc = ["'self'", apiOrigin, wsOrigin].filter(Boolean).join(' ');

  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self'",
    `connect-src ${connectSrc}`,
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function buildDashboardSecurityHeaders(
  nonce: string,
  apiBaseUrl: string,
): Record<string, string> {
  return {
    'Content-Security-Policy': buildDashboardCsp(nonce, apiBaseUrl),
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'x-nonce': nonce,
  };
}
