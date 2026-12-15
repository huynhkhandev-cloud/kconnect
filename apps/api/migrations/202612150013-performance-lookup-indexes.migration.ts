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
 * S5.5 / T5.5.3 Performance index review:
 * Partial unique indexes with `partialFilterExpression: { deleted_at: null }` enforce uniqueness
 * for active documents, but MongoDB cannot use them for `{ deleted_at: null }` queries because
 * equality to `null` also matches missing fields. Add non-partial compound lookup indexes for
 * hot login, widget channel token, contact external_id, and automation rule evaluation paths.
 */
export async function up(db: Db): Promise<void> {
  await ensureIndex(
    db,
    'contacts',
    { external_id: 1, deleted_at: 1 },
    { name: 'idx_contacts_external_id_deleted_at' },
  );
  await ensureIndex(
    db,
    'users',
    { email: 1, deleted_at: 1 },
    { name: 'idx_users_email_deleted_at' },
  );
  await ensureIndex(
    db,
    'channels',
    { public_token: 1, deleted_at: 1 },
    { name: 'idx_channels_public_token_deleted_at' },
  );
  await ensureIndex(
    db,
    'automation_rules',
    { trigger: 1, is_active: 1, deleted_at: 1, position: 1 },
    { name: 'idx_automation_rules_lookup' },
  );
}

export async function down(_db: Db): Promise<void> {
  // Expand -> migrate -> contract policy retains indexes on rollback.
}
