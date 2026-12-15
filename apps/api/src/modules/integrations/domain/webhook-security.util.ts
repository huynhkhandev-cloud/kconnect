import { createHash, createHmac, randomBytes } from 'node:crypto';
import { BlockList, isIP } from 'node:net';

export function generateApiTokenValue(): {
  plainToken: string;
  tokenPrefix: string;
  tokenHash: string;
} {
  const randomPart = randomBytes(24).toString('hex');
  const plainToken = `kc_live_${randomPart}`;
  const tokenPrefix = plainToken.slice(0, 16);
  const tokenHash = hashApiToken(plainToken);
  return { plainToken, tokenPrefix, tokenHash };
}

export function hashApiToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString('hex')}`;
}

export function computeOutboundWebhookSignature(secret: string, rawBody: string): string {
  const digest = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  return `sha256=${digest}`;
}

/**
 * Exponential backoff delay in milliseconds:
 * attempt 1 -> 30s, attempt 2 -> 120s, attempt 3 -> 480s, attempt 4 -> 1920s.
 */
export function computeWebhookRetryDelayMs(attemptCount: number): number {
  const exponent = Math.max(0, attemptCount - 1);
  return Math.min(3_600_000, 30_000 * Math.pow(4, exponent));
}

const blockedNetworks = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  blockedNetworks.addSubnet(network, prefix, 'ipv4');
}
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');
blockedNetworks.addSubnet('2001::', 23, 'ipv6');
blockedNetworks.addSubnet('2001:db8::', 32, 'ipv6');
blockedNetworks.addSubnet('2002::', 16, 'ipv6');
blockedNetworks.addSubnet('3fff::', 20, 'ipv6');

export function isPublicWebhookAddress(address: string): boolean {
  if (isIP(address) === 4) return !blockedNetworks.check(address, 'ipv4');
  return (
    isIP(address) === 6 &&
    globalIpv6.check(address, 'ipv6') &&
    !blockedNetworks.check(address, 'ipv6')
  );
}

/**
 * Strict SSRF guard for outbound webhook destination URLs (docs/11-security.md §4):
 * - Enforces HTTPS only
 * - Rejects embedded credentials
 * - Blocks localhost, internal domains, loopback, RFC1918, link-local, and cloud metadata IPs
 */
export function validateSsrfSafeWebhookUrl(
  rawUrl: string,
): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL format' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Webhook URL must use https://' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Webhook URL must not include embedded credentials' };
  }

  const host = parsed.hostname
    .replace(/^\[|\]$/g, '')
    .toLowerCase()
    .replace(/\.$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return { ok: false, reason: 'Loopback and internal hostnames are blocked' };
  }

  if (isIP(host) && !isPublicWebhookAddress(host)) {
    return { ok: false, reason: 'Private or reserved IP addresses are blocked' };
  }

  return { ok: true, url: parsed };
}
