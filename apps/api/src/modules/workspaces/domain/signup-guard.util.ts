import { RESERVED_WORKSPACE_SLUGS } from '@kconnect/shared';

export const DISPOSABLE_EMAIL_DOMAINS = new Set<string>([
  '10minutemail.com',
  '10minutemail.net',
  'dispostable.com',
  'fakeinbox.com',
  'getnada.com',
  'guerrillamail.com',
  'guerrillamail.org',
  'maildrop.cc',
  'mailinator.com',
  'mailnesia.com',
  'mohmal.com',
  'sharklasers.com',
  'temp-mail.org',
  'tempmail.com',
  'tempmail.net',
  'throwawaymail.com',
  'trashmail.com',
  'yopmail.com',
]);

export function isDisposableEmail(email: string): boolean {
  const atIndex = email.lastIndexOf('@');
  if (atIndex === -1) return false;
  const domain = email
    .slice(atIndex + 1)
    .trim()
    .toLowerCase();
  return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export function checkWorkspaceSlugFormat(
  rawSlug: string,
  extraReserved: readonly string[] = [],
): { normalized: string; valid: boolean; reason?: 'invalid' | 'reserved' } {
  const normalized = rawSlug.trim().toLowerCase();
  if (!SLUG_REGEX.test(normalized) || normalized.includes('--')) {
    return { normalized, valid: false, reason: 'invalid' };
  }
  const reserved = new Set<string>([
    ...RESERVED_WORKSPACE_SLUGS,
    ...extraReserved.map((s) => s.trim().toLowerCase()),
  ]);
  if (reserved.has(normalized)) {
    return { normalized, valid: false, reason: 'reserved' };
  }
  return { normalized, valid: true };
}

export function deriveWorkspaceSlug(workspaceName: string): string {
  const ascii = workspaceName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 36);

  let candidate = ascii.length >= 3 ? ascii : `ws-${ascii || 'team'}`;
  const format = checkWorkspaceSlugFormat(candidate);
  if (!format.valid) {
    candidate = `${candidate.slice(0, 32)}-ws`;
  }
  return candidate;
}
