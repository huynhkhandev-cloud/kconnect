const path = require('node:path');
const fs = require('node:fs');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return;
  }
  const content = fs.readFileSync(filePath, 'utf8');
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
    const rawValue = trimmed.slice(eqIndex + 1).trim();
    const value = rawValue.replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.resolve(__dirname, '.env.local'));
loadEnvFile(path.resolve(__dirname, '.env'));

module.exports = {
  mongodb: {
    url: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017',
    databaseName: process.env.MONGODB_DB_NAME || 'kconnect_dev',
  },
  migrationsDir: path.resolve(__dirname, 'migrations'),
  changelogCollectionName: 'migrations_changelog',
  lockCollectionName: 'migrations_changelog_lock',
  lockTtl: 60,
  migrationFileExtension: '.ts',
  useFileHash: false,
  moduleSystem: 'esm',
};
