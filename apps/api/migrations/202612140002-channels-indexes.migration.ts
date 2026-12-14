import type { Db } from 'mongodb';

async function ensureIndex(
  db: Db,
  collectionName: string,
  keys: Record<string, 1 | -1>,
  options: Record<string, unknown>,
): Promise<void> {
  await db.collection(collectionName).createIndex(keys, options);
}

/**
 * Adds indexes for channels collection (docs/05-data-model.md §4.2).
 */
export async function up(db: Db): Promise<void> {
  await ensureIndex(
    db,
    'channels',
    { public_token: 1 },
    {
      name: 'uq_channels_public_token',
      unique: true,
      partialFilterExpression: { deleted_at: null },
    },
  );
  await ensureIndex(db, 'channels', { type: 1 }, { name: 'idx_channels_type' });
}

export async function down(_db: Db): Promise<void> {
  // Expand -> migrate -> contract policy retains indexes on rollback.
}
