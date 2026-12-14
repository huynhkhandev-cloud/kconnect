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
 * Baseline indexes for Foundation collections (docs/05-data-model.md).
 * Idempotent: MongoDB createIndex with identical name/spec is a safe no-op.
 */
export async function up(db: Db): Promise<void> {
  // users
  await ensureIndex(
    db,
    'users',
    { email: 1 },
    {
      name: 'uq_users_email',
      unique: true,
      partialFilterExpression: { deleted_at: null },
    },
  );
  await ensureIndex(db, 'users', { role: 1, status: 1 }, { name: 'idx_users_role_status' });
  await ensureIndex(
    db,
    'users',
    { availability: 1, status: 1 },
    { name: 'idx_users_availability_status' },
  );

  // refresh_tokens
  await ensureIndex(
    db,
    'refresh_tokens',
    { token_hash: 1 },
    { name: 'uq_refresh_tokens_token_hash', unique: true },
  );
  await ensureIndex(db, 'refresh_tokens', { user_id: 1 }, { name: 'idx_refresh_tokens_user_id' });
  await ensureIndex(
    db,
    'refresh_tokens',
    { family_id: 1 },
    { name: 'idx_refresh_tokens_family_id' },
  );
  await ensureIndex(
    db,
    'refresh_tokens',
    { expires_at: 1 },
    { name: 'idx_refresh_tokens_expires_at', expireAfterSeconds: 0 },
  );

  // password_resets
  await ensureIndex(
    db,
    'password_resets',
    { token_hash: 1 },
    { name: 'uq_password_resets_token_hash', unique: true },
  );
  await ensureIndex(
    db,
    'password_resets',
    { expires_at: 1 },
    { name: 'idx_password_resets_expires_at', expireAfterSeconds: 0 },
  );

  // teams & team_members
  await ensureIndex(
    db,
    'teams',
    { name: 1 },
    {
      name: 'uq_teams_name',
      unique: true,
      partialFilterExpression: { deleted_at: null },
      collation: { locale: 'en', strength: 2 },
    },
  );
  await ensureIndex(db, 'teams', { is_active: 1 }, { name: 'idx_teams_is_active' });
  await ensureIndex(
    db,
    'team_members',
    { team_id: 1, user_id: 1 },
    { name: 'uq_team_members_team_id_user_id', unique: true },
  );
  await ensureIndex(db, 'team_members', { user_id: 1 }, { name: 'idx_team_members_user_id' });

  // audit_logs & app_settings
  await ensureIndex(
    db,
    'audit_logs',
    { entity_type: 1, entity_id: 1, created_at: -1 },
    { name: 'idx_audit_logs_entity_type_entity_id_created_at' },
  );
  await ensureIndex(
    db,
    'audit_logs',
    { actor_id: 1, created_at: -1 },
    { name: 'idx_audit_logs_actor_id_created_at' },
  );
  await ensureIndex(db, 'app_settings', { key: 1 }, { name: 'uq_app_settings_key', unique: true });

  // counters baseline document (upsert only if missing)
  await db
    .collection<{ _id: string; seq: number }>('counters')
    .updateOne({ _id: 'ticket_code' }, { $setOnInsert: { seq: 0 } }, { upsert: true });
}

export async function down(_db: Db): Promise<void> {
  // Migrations follow expand -> migrate -> contract (docs/14-deployment.md §6);
  // baseline indexes are retained on rollback for backward compatibility.
}
