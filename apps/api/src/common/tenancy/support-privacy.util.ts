const credentialField =
  /password|passwd|secret|token|api[_-]?key|encrypted|credential|authorization|private[_-]?key|cookie|totp|recovery[_-]?code|^imap$|^smtp$/i;

function privateEntry(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const entry = value as { visibility?: unknown; metadata?: { visibility?: unknown } };
  return entry.visibility === 'private' || entry.metadata?.visibility === 'private';
}

export function supportResponse(value: unknown): unknown {
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  if (Array.isArray(value)) return value.filter((item) => !privateEntry(item)).map(supportResponse);
  if (privateEntry(value)) return null;
  const fields = Object.entries(value as Record<string, unknown>).filter(([key, item]) => {
    if (key === 'has_identity_secret') return typeof item === 'boolean';
    return key === 'public_token' || !credentialField.test(key);
  });
  return Object.fromEntries(fields.map(([key, item]) => [key, supportResponse(item)]));
}
