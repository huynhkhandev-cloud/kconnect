import { resolve } from 'node:path';
import type { Db } from 'mongodb';

export interface RunMigrationsOptions {
  uri: string;
  dbName: string;
  migrationsDir?: string;
}

interface MigrateMongoModule {
  config: {
    set(cfg: Record<string, unknown>): void;
  };
  database: {
    connect(): Promise<{ db: Db; client: { close(): Promise<void> } }>;
  };
  up(db: Db, client: unknown): Promise<string[]>;
}

export async function runMigrations(options: RunMigrationsOptions): Promise<string[]> {
  const migrationsDir = options.migrationsDir ?? resolve(process.cwd(), 'migrations');

  const migrateMongo = (await import('migrate-mongo')) as unknown as MigrateMongoModule;

  migrateMongo.config.set({
    mongodb: {
      url: options.uri,
      databaseName: options.dbName,
    },
    migrationsDir,
    changelogCollectionName: 'migrations_changelog',
    lockCollectionName: 'migrations_changelog_lock',
    lockTtl: 60,
    migrationFileExtension: '.ts',
    useFileHash: false,
    moduleSystem: 'esm',
  });

  const { db, client } = await migrateMongo.database.connect();
  try {
    return await migrateMongo.up(db, client);
  } finally {
    await client.close();
  }
}
