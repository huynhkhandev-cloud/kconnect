export interface SecretGuardFinding {
  rule: string;
  preview: string;
}

export interface SecretGuardResult {
  clean: boolean;
  findings: SecretGuardFinding[];
}

const SECRET_RULES: ReadonlyArray<{ rule: string; pattern: RegExp }> = [
  { rule: 'aws_access_key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { rule: 'private_key_block', pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { rule: 'context_hub_key', pattern: /\borgk_[a-zA-Z0-9_-]{12,}\b/g },
  { rule: 'openai_or_stripe_key', pattern: /\b(?:sk|rk)_(?:live|test|proj)_[a-zA-Z0-9_-]{16,}\b/g },
  { rule: 'github_token', pattern: /\b(?:ghp|gho|ghs|github_pat)_[a-zA-Z0-9_]{20,}\b/g },
  { rule: 'mongodb_uri_credentials', pattern: /mongodb(?:\+srv)?:\/\/[^/\s:@]+:[^/\s@]+@/gi },
  { rule: 'postgres_uri_credentials', pattern: /postgres(?:ql)?:\/\/[^/\s:@]+:[^/\s@]+@/gi },
  {
    rule: 'hardcoded_password_assignment',
    pattern: /\b(?:password|passwd|db_pass|api_secret|client_secret)\s*[:=]\s*['"]?[^\s'"]{8,}/gi,
  },
  { rule: 'bearer_token', pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]{24,}=*\b/g },
];

function maskMatch(raw: string): string {
  if (raw.length <= 8) return '***';
  return `${raw.slice(0, 4)}***${raw.slice(-3)}`;
}

/**
 * Secret Guard scanner for AI knowledge documents (T7.2.3, docs/21 §8).
 * Blocks uploading documents containing API keys, passwords, private keys or DB credentials.
 */
export function scanDocumentForSecrets(title: string, body: string): SecretGuardResult {
  const combined = `${title}\n${body}`;
  const findings: SecretGuardFinding[] = [];

  for (const { rule, pattern } of SECRET_RULES) {
    pattern.lastIndex = 0;
    const match = pattern.exec(combined);
    if (match) {
      findings.push({ rule, preview: maskMatch(match[0]) });
    }
  }

  return {
    clean: findings.length === 0,
    findings,
  };
}
