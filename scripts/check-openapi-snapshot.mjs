import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const snapshotPath = join(process.cwd(), 'apps/api/openapi.snapshot.json');
const generatedPath = join(process.cwd(), 'apps/api/dist/openapi.generated.json');

if (!existsSync(snapshotPath) && !existsSync(generatedPath)) {
  process.stdout.write(
    'OpenAPI snapshot check skipped (no snapshot generated yet; enabled in S0.4).\n',
  );
  process.exit(0);
}

if (!existsSync(snapshotPath) || !existsSync(generatedPath)) {
  process.stderr.write(
    'OpenAPI snapshot mismatch: one of openapi.snapshot.json or dist/openapi.generated.json is missing.\n',
  );
  process.exit(1);
}

const snapshot = readFileSync(snapshotPath, 'utf8').trim();
const generated = readFileSync(generatedPath, 'utf8').trim();
if (snapshot !== generated) {
  process.stderr.write(
    'OpenAPI snapshot drift detected! Update apps/api/openapi.snapshot.json in the same PR.\n',
  );
  process.exit(1);
}

process.stdout.write('OpenAPI snapshot check passed.\n');
