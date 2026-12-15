import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SECRET_RULES = [
  {
    id: 'aws-access-key-id',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
    message: 'Possible AWS Access Key ID detected',
  },
  {
    id: 'github-token',
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/,
    message: 'Possible GitHub personal access token detected',
  },
  {
    id: 'private-key',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/,
    message: 'Private key material detected',
  },
  {
    id: 'mongodb-uri-credentials',
    pattern: /mongodb(?:\+srv)?:\/\/[^/\s:@]+:[^/\s@]+@[^/\s]+/i,
    message: 'MongoDB URI with embedded credentials detected',
  },
  {
    id: 'generic-hardcoded-secret',
    pattern:
      /\b(?:JWT_ACCESS_SECRET|APP_ENCRYPTION_KEY|SESSION_COOKIE_SECRET|CLOUDFLARE_EMAIL_API_TOKEN|API_KEY|SECRET_KEY)\s*(?:=\s*['"]?|:\s*['"`])(?!<|YOUR_|PLACEHOLDER|REPLACE_ME|changeme|example)[A-Za-z0-9+/=_-]{16,}/,
    message: 'Possible hardcoded secret assignment detected',
  },
];

const IGNORED_PATH_PATTERNS = [/\.env\.example$/, /secret-scan\.test\.mjs$/, /package-lock\.json$/];
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', '.next', 'coverage', 'out', 'var']);

export function scanTextForSecrets(text, filePath) {
  if (IGNORED_PATH_PATTERNS.some((re) => re.test(filePath))) {
    return [];
  }
  const findings = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    for (const rule of SECRET_RULES) {
      if (rule.pattern.test(line)) {
        findings.push({
          file: filePath,
          line: index + 1,
          ruleId: rule.id,
          message: rule.message,
        });
      }
    }
  });
  return findings;
}

function runGitleaksIfInstalled(mode) {
  const probe = spawnSync('gitleaks', ['version'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    return { available: false, ok: true };
  }

  const args =
    mode === 'staged'
      ? ['protect', '--staged', '--redact', '--config', '.gitleaks.toml']
      : ['detect', '--no-git', '--redact', '--config', '.gitleaks.toml'];

  const run = spawnSync('gitleaks', args, { stdio: 'inherit' });
  return { available: true, ok: run.status === 0 };
}

function getStagedFiles() {
  const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACM'], {
    encoding: 'utf8',
  });
  return out
    .split(/\r?\n/)
    .map((f) => f.trim())
    .filter(Boolean);
}

function getStagedFileContent(filePath) {
  return execFileSync('git', ['show', `:${filePath}`], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
}

function walkRepoFiles(dir, rootDir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) {
      continue;
    }
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walkRepoFiles(full, rootDir, out);
    } else if (stat.size <= 1024 * 1024) {
      out.push(relative(rootDir, full));
    }
  }
  return out;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const mode = process.argv.includes('--all') ? 'all' : 'staged';
  const gitleaksResult = runGitleaksIfInstalled(mode);
  if (!gitleaksResult.ok) {
    process.exit(1);
  }

  const rootDir = process.cwd();
  const findings = [];
  if (mode === 'staged') {
    for (const filePath of getStagedFiles()) {
      try {
        findings.push(...scanTextForSecrets(getStagedFileContent(filePath), filePath));
      } catch {
        continue;
      }
    }
  } else {
    for (const filePath of walkRepoFiles(rootDir, rootDir)) {
      try {
        findings.push(
          ...scanTextForSecrets(readFileSync(join(rootDir, filePath), 'utf8'), filePath),
        );
      } catch {
        continue;
      }
    }
  }

  if (findings.length > 0) {
    for (const f of findings) {
      process.stderr.write(`[secret-scan] ${f.file}:${f.line} (${f.ruleId}) ${f.message}\n`);
    }
    process.exit(1);
  }

  process.stdout.write(
    `Secret scan passed${gitleaksResult.available ? ' (gitleaks + pattern check)' : ' (pattern check)'}.\n`,
  );
}
