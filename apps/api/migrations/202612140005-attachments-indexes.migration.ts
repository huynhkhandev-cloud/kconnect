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
 * Indexes for attachments collection (S1.7, docs/05-data-model.md §5.5).
 */
export async function up(db: Db): Promise<void> {
  await ensureIndex(db, 'attachments', { ticket_id: 1 }, { name: 'idx_attachments_ticket_id' });
  await ensureIndex(db, 'attachments', { message_id: 1 }, { name: 'idx_attachments_message_id' });
  await ensureIndex(
    db,
    'attachments',
    { uploaded_by_type: 1, uploaded_by_id: 1, created_at: -1 },
    { name: 'idx_attachments_uploader_created_at' },
  );
  await ensureIndex(
    db,
    'attachments',
    { storage_path: 1 },
    { name: 'idx_attachments_storage_path' },
  );
}

export async function down(_db: Db): Promise<void> {
  // Retained for backward compatibility.
}
