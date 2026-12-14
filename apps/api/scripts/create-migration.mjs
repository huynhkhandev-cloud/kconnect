import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const rawName = process.argv.slice(2).join('-').trim();
if (!rawName) {
  process.stderr.write(
    'Usage: npm run db:migrate:create -w apps/api -- <short-kebab-description>\n',
  );
  process.exit(1);
}

const slug = rawName
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const timestamp = [
  now.getUTCFullYear(),
  pad(now.getUTCMonth() + 1),
  pad(now.getUTCDate()),
  pad(now.getUTCHours()),
  pad(now.getUTCMinutes()),
].join('');

const migrationsDir = resolve(import.meta.dirname, '../migrations');
mkdirSync(migrationsDir, { recursive: true });

const fileName = `${timestamp}-${slug}.migration.ts`;
const filePath = join(migrationsDir, fileName);

const template = `import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  // Implement idempotent schema/index migration here.
  void db;
}

export async function down(db: Db): Promise<void> {
  // Migrations should remain backward-compatible across rollbacks.
  void db;
}
`;

writeFileSync(filePath, template, 'utf8');
process.stdout.write(`Created migration: apps/api/migrations/${fileName}\n`);
