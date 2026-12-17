const PRIVATE_IPV4_RE = /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[0-1])\.)/;

export interface HubUrlValidationOptions {
  allowedHosts: string[];
  allowHttpLocalhost?: boolean;
}

export interface HubUrlValidationResult {
  ok: boolean;
  normalizedUrl?: string;
  reason?: string;
}

/**
 * Validates Context Hub egress URLs to prevent SSRF via malicious `base_url` (docs/21 §8).
 * - Enforces HTTPS (except explicit localhost/127.0.0.1 in dev/test when enabled)
 * - Enforces host allow-list (`CONTEXT_HUB_ALLOWED_HOSTS`)
 * - Rejects embedded credentials and private/link-local IP literals
 */
export function validateHubBaseUrl(
  rawUrl: string,
  options: HubUrlValidationOptions,
): HubUrlValidationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Invalid Context Hub URL' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Context Hub URL must not contain embedded credentials' };
  }

  const hostname = parsed.hostname.toLowerCase();
  const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';

  if (parsed.protocol !== 'https:') {
    if (!(options.allowHttpLocalhost && isLocalhost && parsed.protocol === 'http:')) {
      return { ok: false, reason: 'Context Hub URL must use HTTPS' };
    }
  }

  if (!isLocalhost && (PRIVATE_IPV4_RE.test(hostname) || hostname === '0.0.0.0')) {
    return { ok: false, reason: 'Private or link-local IP addresses are not permitted' };
  }

  const allowed = options.allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean);

  const hostMatches = allowed.some(
    (entry) => entry === hostname || entry === parsed.host.toLowerCase(),
  );
  if (!hostMatches && !(options.allowHttpLocalhost && isLocalhost)) {
    return {
      ok: false,
      reason: `Host '${hostname}' is not in the allowed Context Hub egress list`,
    };
  }

  // Strip trailing slash and any query/fragment from base URL
  const normalizedUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  return { ok: true, normalizedUrl };
}

/**
 * Ensures any redirect location stays strictly on the same origin as the validated hub URL.
 */
export function isSameOriginRedirect(originalUrl: string, locationHeader: string): boolean {
  try {
    const orig = new URL(originalUrl);
    const next = new URL(locationHeader, orig);
    return orig.origin === next.origin;
  } catch {
    return false;
  }
}

export function extractKeyLast4(apiKey: string): string {
  const trimmed = apiKey.trim();
  return trimmed.length >= 4 ? trimmed.slice(-4) : trimmed;
}
