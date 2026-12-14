import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runSeed } from '../src/infrastructure/database/seed.util';

function loadEnvFile(filePath: string): void {
  if (!existsSync(filePath)) {
    return;
  }
  const content = readFileSync(filePath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed
      .slice(eqIndex + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

async function main(): Promise<void> {
  const apiRoot = resolve(__dirname, '..');
  loadEnvFile(resolve(apiRoot, '.env.local'));
  loadEnvFile(resolve(apiRoot, '.env'));

  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME ?? 'kconnect_dev';
  const appEncryptionKey = process.env.APP_ENCRYPTION_KEY;

  if (!uri) {
    process.stderr.write('Error: MONGODB_URI is required (check apps/api/.env.local).\n');
    process.exit(1);
  }
  if (!appEncryptionKey) {
    process.stderr.write('Error: APP_ENCRYPTION_KEY is required (check apps/api/.env.local).\n');
    process.exit(1);
  }

  const result = await runSeed({ uri, dbName, nodeEnv, appEncryptionKey });

  process.stdout.write('\nKConnect seed complete:\n');
  process.stdout.write(
    `  - Team created: ${result.createdTeam ? 'yes (General Support)' : 'already exists'}\n`,
  );
  process.stdout.write(`  - Memberships added: ${result.createdMemberships}\n`);
  process.stdout.write(
    `  - Web chat channel: ${result.createdChannel ? `created (public_token=${result.channelPublicToken})` : 'already exists'}\n`,
  );
  process.stdout.write(`  - Canned responses added: ${result.createdCannedResponses}\n`);

  if (result.createdUsers.length > 0) {
    process.stdout.write(
      '\nGenerated demo credentials (printed ONCE — store locally, never commit):\n',
    );
    for (const cred of result.createdUsers) {
      process.stdout.write(`  [${cred.role.padEnd(7)}] ${cred.email} / ${cred.password}\n`);
    }
  } else {
    process.stdout.write('\nDemo users already exist — existing credentials left unchanged.\n');
  }
  process.stdout.write('\n');
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Seed failed: ${message}\n`);
  process.exit(1);
});
