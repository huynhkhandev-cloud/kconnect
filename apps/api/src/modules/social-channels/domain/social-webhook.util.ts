import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

function safeStringCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Zalo OA Webhook MAC:
 * mac = sha256(appId + rawBody + timestamp + oaSecretKey)
 * Header format: "mac=<64-hex>"
 */
export function computeZaloWebhookMac(
  appId: string,
  rawBody: string,
  timestamp: string,
  oaSecretKey: string,
): string {
  const digest = createHash('sha256')
    .update(`${appId}${rawBody}${timestamp}${oaSecretKey}`, 'utf8')
    .digest('hex');
  return `mac=${digest}`;
}

export function verifyZaloWebhookSignature(params: {
  appId: string;
  rawBody: string;
  timestamp: string;
  oaSecretKey: string;
  headerValue: string | undefined;
}): boolean {
  if (!params.headerValue || !params.oaSecretKey) return false;
  const expected = computeZaloWebhookMac(
    params.appId,
    params.rawBody,
    params.timestamp,
    params.oaSecretKey,
  );
  return safeStringCompare(expected.toLowerCase(), params.headerValue.trim().toLowerCase());
}

/**
 * Meta / Facebook Messenger Webhook Signature:
 * X-Hub-Signature-256: sha256=<hmac-sha256(appSecret, rawBody)>
 */
export function computeFacebookWebhookSignature(appSecret: string, rawBody: string): string {
  const digest = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex');
  return `sha256=${digest}`;
}

export function verifyFacebookWebhookSignature(
  appSecret: string,
  rawBody: string,
  headerValue: string | undefined,
): boolean {
  if (!headerValue || !appSecret) return false;
  const expected = computeFacebookWebhookSignature(appSecret, rawBody);
  return safeStringCompare(expected.toLowerCase(), headerValue.trim().toLowerCase());
}

export function verifyConstantTimeToken(expected: string, actual: string | undefined): boolean {
  if (!actual || !expected) return false;
  return safeStringCompare(expected, actual);
}

/**
 * Enforces platform reply windows (Zalo OA 48h interaction window, Meta Messenger 24h standard window).
 */
export function isWithinPlatformReplyWindow(
  lastCustomerMessageAt: Date | null | undefined,
  windowHours: number,
  now: Date = new Date(),
): boolean {
  if (!lastCustomerMessageAt) return false;
  const elapsedMs = now.getTime() - lastCustomerMessageAt.getTime();
  return elapsedMs >= 0 && elapsedMs <= windowHours * 3_600_000;
}

export function formatSocialInboundMessage(
  text: string | undefined,
  attachments?: Array<{ type: string; url?: string; name?: string }>,
): string {
  const parts: string[] = [];
  if (text && text.trim().length > 0) {
    parts.push(text.trim());
  }
  for (const att of attachments ?? []) {
    const safeUrl =
      att.url && (att.url.startsWith('https://') || att.url.startsWith('http://')) ? att.url : null;
    if (safeUrl) {
      parts.push(`[${att.type}${att.name ? `: ${att.name}` : ''}](${safeUrl})`);
    } else {
      parts.push(`[${att.type}${att.name ? `: ${att.name}` : ''}]`);
    }
  }
  return parts.join('\n').slice(0, 10_000) || '(Attachment message)';
}
