import type { Db } from 'mongodb';

const NINETY_DAYS_SECONDS = 90 * 24 * 60 * 60;

async function ensureIndex(
  db: Db,
  collectionName: string,
  keys: Record<string, 1 | -1>,
  options: Record<string, unknown>,
): Promise<void> {
  await db.collection(collectionName).createIndex(keys, options);
}

/**
 * Indexes for canned_responses, business_hours, and notifications (S1.10, S1.11, S1.12).
 */
export async function up(db: Db): Promise<void> {
  await ensureIndex(
    db,
    'canned_responses',
    { scope: 1, team_id: 1 },
    { name: 'idx_canned_responses_scope_team_id' },
  );
  await ensureIndex(
    db,
    'canned_responses',
    { scope: 1, owner_key: 1, shortcut: 1 },
    { name: 'uq_canned_responses_scope_owner_shortcut', unique: true },
  );

  await ensureIndex(
    db,
    'business_hours',
    { name: 1 },
    { name: 'uq_business_hours_name', unique: true, collation: { locale: 'en', strength: 2 } },
  );

  await ensureIndex(
    db,
    'notifications',
    { user_id: 1, is_read: 1, created_at: -1 },
    { name: 'idx_notifications_user_id_is_read_created_at' },
  );
  await ensureIndex(
    db,
    'notifications',
    { created_at: 1 },
    { name: 'idx_notifications_created_at_ttl', expireAfterSeconds: NINETY_DAYS_SECONDS },
  );
}

export async function down(_db: Db): Promise<void> {
  // Retained for backward compatibility.
}
