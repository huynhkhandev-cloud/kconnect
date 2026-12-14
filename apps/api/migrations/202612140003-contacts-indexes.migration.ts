import type { Db } from 'mongodb';

async function ensureIndex(
  db: Db,
  collectionName: string,
  keys: Record<string, 1 | -1 | 'text'>,
  options: Record<string, unknown>,
): Promise<void> {
  await db.collection(collectionName).createIndex(keys, options);
}

/**
 * Adds indexes for contacts collection (docs/05-data-model.md §4.1).
 */
export async function up(db: Db): Promise<void> {
  await ensureIndex(db, 'contacts', { visitor_ids: 1 }, { name: 'idx_contacts_visitor_ids' });
  await ensureIndex(
    db,
    'contacts',
    { external_id: 1 },
    {
      name: 'uq_contacts_external_id',
      unique: true,
      partialFilterExpression: {
        external_id: { $type: 'string' },
        deleted_at: null,
      },
    },
  );
  await ensureIndex(db, 'contacts', { email: 1 }, { name: 'idx_contacts_email' });
  await ensureIndex(
    db,
    'contacts',
    { name: 'text', email: 'text' },
    { name: 'idx_contacts_name_email_text' },
  );
}

export async function down(_db: Db): Promise<void> {
  // Expand -> migrate -> contract policy retains indexes on rollback.
}
