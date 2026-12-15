import { createHmac, timingSafeEqual } from 'node:crypto';

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'b',
  'strong',
  'i',
  'em',
  'u',
  'ul',
  'ol',
  'li',
  'blockquote',
  'a',
  'code',
  'pre',
  'div',
  'span',
]);

const STRIP_CONTENT_TAGS = ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form'];

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Strict allowlist HTML sanitizer for inbound email bodies (docs/11-security.md §5).
 * Strips scripts, iframes, styles, event handlers, and non-http(s)/mailto links.
 */
export function sanitizeEmailHtml(rawHtml: string): string {
  let cleaned = rawHtml.replace(/\0/g, '');

  // 1. Remove dangerous block tags together with their inner contents
  for (const tag of STRIP_CONTENT_TAGS) {
    const blockRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    cleaned = cleaned.replace(blockRe, '');
    const selfClosingRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    cleaned = cleaned.replace(selfClosingRe, '');
  }

  // 2. Remove HTML comments
  cleaned = cleaned.replace(/<!--[\s\S]*?-->/g, '');

  // 3. Filter remaining tags strictly against ALLOWED_TAGS and strip all attributes except safe href on <a>
  cleaned = cleaned.replace(
    /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g,
    (_full, slash: string, rawTag: string, rawAttrs: string) => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        return '';
      }
      if (slash === '/') {
        return `</${tag}>`;
      }
      if (tag === 'br') {
        return '<br />';
      }
      if (tag === 'a') {
        const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(rawAttrs);
        const rawHref = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '';
        const safeHref = sanitizeHref(rawHref);
        if (!safeHref) {
          return '<a>';
        }
        return `<a href="${escapeHtmlAttr(safeHref)}" rel="noopener noreferrer nofollow" target="_blank">`;
      }
      return `<${tag}>`;
    },
  );

  return cleaned.trim();
}

export function htmlToPlainText(rawHtml: string): string {
  const safe = sanitizeEmailHtml(rawHtml);
  return safe
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|blockquote|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Strips quoted history and standard "-- " signatures from an email reply.
 */
export function stripQuotedEmailReply(rawText: string): string {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';

  const lines = normalized.split('\n');
  const kept: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (
      /^On .+ wrote:$/i.test(trimmed) ||
      /^-{3,}\s*Original Message\s*-{3,}$/i.test(trimmed) ||
      /^From:\s.+$/i.test(trimmed) ||
      trimmed === '--' ||
      line === '-- '
    ) {
      break;
    }
    if (trimmed.startsWith('>')) {
      continue;
    }
    kept.push(line);
  }

  const result = kept.join('\n').trim();
  return result.length > 0 ? result : normalized;
}

export function normalizeEmailMessageId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function extractTicketCodeFromSubject(subject: string): string | null {
  const bracketed = /\[(KC-\d{4,})\]/i.exec(subject);
  if (bracketed?.[1]) {
    return bracketed[1].toUpperCase();
  }
  const bare = /\b(KC-\d{6,})\b/i.exec(subject);
  return bare?.[1] ? bare[1].toUpperCase() : null;
}

export function detectAutoReplyOrBounce(input: {
  fromEmail: string;
  subject: string;
  headers?: Record<string, string>;
  isBounce?: boolean;
}): 'bounce' | 'auto_reply' | null {
  const fromLower = input.fromEmail.trim().toLowerCase();
  const subjectLower = input.subject.trim().toLowerCase();

  const normalizedHeaders = new Map<string, string>();
  for (const [key, val] of Object.entries(input.headers ?? {})) {
    normalizedHeaders.set(key.trim().toLowerCase(), val.trim().toLowerCase());
  }

  if (
    input.isBounce ||
    fromLower.startsWith('mailer-daemon@') ||
    fromLower.startsWith('postmaster@') ||
    subjectLower.startsWith('delivery status notification') ||
    subjectLower.startsWith('undelivered mail returned to sender') ||
    normalizedHeaders.get('content-type')?.includes('multipart/report')
  ) {
    return 'bounce';
  }

  const autoSubmitted = normalizedHeaders.get('auto-submitted');
  if (autoSubmitted && autoSubmitted !== 'no') {
    return 'auto_reply';
  }

  const precedence = normalizedHeaders.get('precedence');
  if (precedence === 'auto_reply' || precedence === 'bulk' || precedence === 'junk') {
    return 'auto_reply';
  }

  if (normalizedHeaders.has('x-autoreply') || normalizedHeaders.has('x-autorespond')) {
    return 'auto_reply';
  }

  const suppress = normalizedHeaders.get('x-auto-response-suppress');
  if (suppress && (suppress.includes('oof') || suppress.includes('auto_reply'))) {
    return 'auto_reply';
  }

  if (/^(automatic reply|out of office|auto-reply|vacation):/i.test(input.subject.trim())) {
    return 'auto_reply';
  }

  return null;
}

export function signEmailWebhookPayload(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body, 'utf8').digest('hex');
}

export function verifyEmailWebhookSignature(
  secret: string,
  body: string,
  providedSignature: string | undefined | null,
): boolean {
  if (!secret || !providedSignature) {
    return false;
  }
  const cleaned = providedSignature.trim().replace(/^sha256=/i, '');
  const expected = signEmailWebhookPayload(secret, body);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(cleaned, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function buildOutboundEmailMessageId(
  ticketCode: string,
  messageId: string,
  fromEmail: string,
): string {
  const domain = fromEmail.includes('@') ? fromEmail.split('@')[1]! : 'kconnect.local';
  const cleanCode = ticketCode.toLowerCase().replace(/[^a-z0-9-]/g, '');
  const cleanId = messageId.replace(/[^a-z0-9]/gi, '');
  return `<kc.${cleanCode}.${cleanId}@${domain}>`;
}
