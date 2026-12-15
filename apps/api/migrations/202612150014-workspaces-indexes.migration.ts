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
 * S6.2 / T6.2.1: Adds indexes for workspaces, workspace_members, workspace_invitations,
 * and platform_role on users (docs/17-saas-multitenancy.md §3).
 */
export async function up(db: Db): Promise<void> {
  await ensureIndex(db, 'workspaces', { slug: 1 }, { name: 'uq_workspaces_slug', unique: true });
  await ensureIndex(
    db,
    'workspaces',
    { status: 1, updated_at: -1 },
    { name: 'idx_workspaces_status_updated_at' },
  );
  await ensureIndex(
    db,
    'workspaces',
    { owner_user_id: 1 },
    { name: 'idx_workspaces_owner_user_id' },
  );

  await ensureIndex(
    db,
    'workspace_members',
    { workspace_id: 1, user_id: 1 },
    { name: 'uq_workspace_members_workspace_user', unique: true },
  );
  await ensureIndex(
    db,
    'workspace_members',
    { user_id: 1, status: 1 },
    { name: 'idx_workspace_members_user_status' },
  );
  await ensureIndex(
    db,
    'workspace_members',
    { workspace_id: 1, status: 1, role: 1 },
    { name: 'idx_workspace_members_workspace_status_role' },
  );

  await ensureIndex(
    db,
    'workspace_invitations',
    { token_hash: 1 },
    { name: 'uq_workspace_invitations_token_hash', unique: true },
  );
  await ensureIndex(
    db,
    'workspace_invitations',
    { workspace_id: 1, email: 1 },
    {
      name: 'uq_workspace_invitations_pending_email',
      unique: true,
      partialFilterExpression: { accepted_at: null },
    },
  );
  await ensureIndex(
    db,
    'workspace_invitations',
    { expires_at: 1 },
    { name: 'idx_workspace_invitations_expires_at_ttl', expireAfterSeconds: 604_800 },
  );

  await ensureIndex(
    db,
    'users',
    { platform_role: 1 },
    {
      name: 'idx_users_platform_role',
      partialFilterExpression: { platform_role: { $type: 'string' } },
    },
  );
}

export async function down(_db: Db): Promise<void> {
  // Expand -> migrate -> contract policy retains indexes on rollback.
}
