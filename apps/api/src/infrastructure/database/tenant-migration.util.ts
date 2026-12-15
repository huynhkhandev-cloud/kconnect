import { Types, type mongo } from 'mongoose';

/**
 * Exhaustive list of tenant-owned collections that must carry `workspace_id`
 * (docs/17-saas-multitenancy.md §2.1 & §8, S6.3 / T6.3.2).
 */
export const TENANT_OWNED_COLLECTIONS = [
  'teams',
  'team_members',
  'contacts',
  'channels',
  'tickets',
  'ticket_messages',
  'ticket_activities',
  'attachments',
  'categories',
  'tags',
  'custom_field_definitions',
  'routing_rules',
  'automation_rules',
  'automation_runs',
  'sla_policies',
  'business_hours',
  'canned_responses',
  'notifications',
  'audit_logs',
  'csat_responses',
  'saved_views',
  'api_tokens',
  'webhook_endpoints',
  'webhook_deliveries',
  'articles',
  'article_categories',
  'app_settings',
  'ticket_suggestions',
  'domain_event_outbox',
] as const;

export interface DefaultWorkspaceMigrationResult {
  workspaceId: Types.ObjectId | null;
  createdWorkspace: boolean;
  membershipsCreated: number;
}

export interface BackfillSummary {
  totalUpdated: number;
  updatedByCollection: Record<string, number>;
}

export interface BackfillVerificationResult {
  ok: boolean;
  totalMissing: number;
  missingByCollection: Record<string, number>;
}

async function ensureIndex(
  db: mongo.Db,
  collectionName: string,
  keys: Record<string, 1 | -1>,
  options: Record<string, unknown>,
): Promise<void> {
  await db.collection(collectionName).createIndex(keys, options);
}

/**
 * T6.3.1: Idempotently creates the default workspace from DEFAULT_WORKSPACE_SLUG
 * and maps existing non-deleted users to workspace_members (first admin = owner).
 */
export async function ensureDefaultWorkspaceAndMemberships(
  db: mongo.Db,
  options: { slug?: string; name?: string } = {},
): Promise<DefaultWorkspaceMigrationResult> {
  const slug = (options.slug ?? process.env.DEFAULT_WORKSPACE_SLUG ?? 'default')
    .trim()
    .toLowerCase();
  const name = (options.name ?? 'Default Workspace').trim();
  const now = new Date();

  const usersCol = db.collection<{
    _id: Types.ObjectId;
    role?: string;
    status?: string;
    availability?: string;
    max_concurrent_tickets?: number;
    open_ticket_count?: number;
    skills?: string[];
    languages?: string[];
    last_assigned_at?: Date | null;
    default_workspace_id?: Types.ObjectId | null;
    deleted_at?: Date | null;
  }>('users');

  const activeUsers = await usersCol
    .find({ deleted_at: null })
    .sort({ created_at: 1, _id: 1 })
    .toArray();

  const workspacesCol = db.collection<{
    _id: Types.ObjectId;
    slug: string;
    name: string;
    status: string;
    owner_user_id: Types.ObjectId;
    plan_id: Types.ObjectId | null;
    subscription_id: Types.ObjectId | null;
    locale: string;
    time_zone: string;
    billing_profile: Record<string, null>;
    storage_prefix: string;
    credit_balance: number;
    suspended_reason: null;
    suspended_at: null;
    deleted_at: null;
    purge_after: null;
    settings_version: number;
    created_at: Date;
    updated_at: Date;
    version: number;
  }>('workspaces');

  let workspace = await workspacesCol.findOne({ slug });
  let createdWorkspace = false;

  if (!workspace) {
    if (activeUsers.length === 0) {
      return { workspaceId: null, createdWorkspace: false, membershipsCreated: 0 };
    }
    const ownerCandidate =
      activeUsers.find((u) => u.role === 'admin' && u.status === 'active') ??
      activeUsers.find((u) => u.role === 'admin') ??
      activeUsers[0]!;

    const newWsId = new Types.ObjectId();
    const doc = {
      _id: newWsId,
      slug,
      name,
      status: 'active',
      owner_user_id: ownerCandidate._id,
      plan_id: null,
      subscription_id: null,
      locale: 'vi',
      time_zone: 'Asia/Ho_Chi_Minh',
      billing_profile: {
        company_name: null,
        tax_code: null,
        address: null,
        invoice_email: null,
      },
      storage_prefix: `ws/${newWsId.toHexString()}/`,
      credit_balance: 0,
      suspended_reason: null,
      suspended_at: null,
      deleted_at: null,
      purge_after: null,
      settings_version: 1,
      created_at: now,
      updated_at: now,
      version: 0,
    };
    await workspacesCol.insertOne(doc);
    workspace = doc;
    createdWorkspace = true;
  }

  const membersCol = db.collection('workspace_members');
  let membershipsCreated = 0;

  for (const user of activeUsers) {
    const existingMember = await membersCol.findOne({
      workspace_id: workspace._id,
      user_id: user._id,
    });
    if (!existingMember) {
      const isOwner = user._id.equals(workspace.owner_user_id);
      const role = isOwner
        ? 'owner'
        : user.role === 'admin' || user.role === 'manager' || user.role === 'agent'
          ? user.role
          : 'agent';
      const memberStatus = user.status === 'disabled' ? 'disabled' : 'active';
      await membersCol.insertOne({
        workspace_id: workspace._id,
        user_id: user._id,
        role,
        status: memberStatus,
        availability: user.availability ?? 'offline',
        max_concurrent_tickets: user.max_concurrent_tickets ?? 5,
        open_ticket_count: user.open_ticket_count ?? 0,
        skills: user.skills ?? [],
        languages: user.languages ?? [],
        last_assigned_at: user.last_assigned_at ?? null,
        created_at: now,
        updated_at: now,
        version: 0,
      });
      membershipsCreated += 1;
    }

    if (!user.default_workspace_id) {
      await usersCol.updateOne(
        { _id: user._id, default_workspace_id: null },
        { $set: { default_workspace_id: workspace._id } },
      );
    }
  }

  // Namespace existing ticket_code counter if present
  const countersCol = db.collection<{ _id: string; seq: number }>('counters');
  const legacyCounter = await countersCol.findOne({ _id: 'ticket_code' });
  const namespacedCounterId = `ws:${workspace._id.toHexString()}:ticket_code`;
  if (legacyCounter) {
    await countersCol.updateOne(
      { _id: namespacedCounterId },
      { $setOnInsert: { seq: legacyCounter.seq } },
      { upsert: true },
    );
  }

  return {
    workspaceId: workspace._id,
    createdWorkspace,
    membershipsCreated,
  };
}

/**
 * T6.3.2: Batched, resumable, idempotent backfill of `workspace_id` across all tenant collections.
 * Writes progress checkpoints to `migration_checkpoints`.
 */
export async function backfillWorkspaceIdsBatched(
  db: mongo.Db,
  workspaceId: Types.ObjectId,
  options: { batchSize?: number } = {},
): Promise<BackfillSummary> {
  const batchSize = Math.max(1, options.batchSize ?? 500);
  const checkpointsCol = db.collection<{
    _id: string;
    collection_name: string;
    workspace_id: Types.ObjectId;
    updated_count: number;
    completed_at: Date;
  }>('migration_checkpoints');

  const updatedByCollection: Record<string, number> = {};
  let totalUpdated = 0;

  for (const collectionName of TENANT_OWNED_COLLECTIONS) {
    const col = db.collection(collectionName);
    let collectionUpdated = 0;

    for (;;) {
      const missingBatch = await col
        .find({ workspace_id: null }, { projection: { _id: 1 } })
        .limit(batchSize)
        .toArray();

      if (missingBatch.length === 0) {
        break;
      }

      const ids = missingBatch.map((doc) => doc._id);
      const res = await col.updateMany(
        { _id: { $in: ids }, workspace_id: null },
        { $set: { workspace_id: workspaceId } },
      );
      collectionUpdated += res.modifiedCount;
      if (res.modifiedCount === 0) {
        break;
      }
    }

    updatedByCollection[collectionName] = collectionUpdated;
    totalUpdated += collectionUpdated;

    await checkpointsCol.updateOne(
      { _id: `s63_backfill:${collectionName}` },
      {
        $set: {
          collection_name: collectionName,
          workspace_id: workspaceId,
          completed_at: new Date(),
        },
        $inc: { updated_count: collectionUpdated },
      },
      { upsert: true },
    );
  }

  return { totalUpdated, updatedByCollection };
}

/**
 * Verifies zero documents are missing `workspace_id` across every tenant-owned collection.
 */
export async function verifyZeroMissingWorkspaceId(
  db: mongo.Db,
): Promise<BackfillVerificationResult> {
  const missingByCollection: Record<string, number> = {};
  let totalMissing = 0;

  for (const collectionName of TENANT_OWNED_COLLECTIONS) {
    const count = await db.collection(collectionName).countDocuments({ workspace_id: null });
    missingByCollection[collectionName] = count;
    totalMissing += count;
  }

  return {
    ok: totalMissing === 0,
    totalMissing,
    missingByCollection,
  };
}

/**
 * T6.3.3: Expand-only creation of `workspace_id`-prefixed compound indexes for hot tenant queries.
 * Retains legacy single-tenant indexes for safe rollback behind FEATURE_MULTI_TENANT.
 */
export async function createWorkspacePrefixedIndexes(db: mongo.Db): Promise<void> {
  await ensureIndex(
    db,
    'tickets',
    { workspace_id: 1, team_id: 1, status: 1, deleted_at: 1, last_message_at: -1 },
    { name: 'idx_ws_tickets_team_status_last_msg' },
  );
  await ensureIndex(
    db,
    'tickets',
    { workspace_id: 1, assignee_id: 1, status: 1, deleted_at: 1, last_message_at: -1 },
    { name: 'idx_ws_tickets_assignee_status_last_msg' },
  );
  await ensureIndex(db, 'tickets', { workspace_id: 1, code: 1 }, { name: 'idx_ws_tickets_code' });
  await ensureIndex(
    db,
    'ticket_messages',
    { workspace_id: 1, ticket_id: 1, created_at: 1 },
    { name: 'idx_ws_ticket_messages_ticket_created' },
  );
  await ensureIndex(
    db,
    'contacts',
    { workspace_id: 1, email: 1, deleted_at: 1 },
    { name: 'idx_ws_contacts_email' },
  );
  await ensureIndex(
    db,
    'contacts',
    { workspace_id: 1, external_id: 1, deleted_at: 1 },
    { name: 'idx_ws_contacts_external_id' },
  );
  await ensureIndex(
    db,
    'channels',
    { workspace_id: 1, type: 1, deleted_at: 1 },
    { name: 'idx_ws_channels_type' },
  );
  await ensureIndex(
    db,
    'teams',
    { workspace_id: 1, is_active: 1, deleted_at: 1 },
    { name: 'idx_ws_teams_active' },
  );
  await ensureIndex(
    db,
    'team_members',
    { workspace_id: 1, team_id: 1, user_id: 1 },
    { name: 'idx_ws_team_members_team_user' },
  );
  await ensureIndex(
    db,
    'articles',
    { workspace_id: 1, status: 1, category_id: 1, updated_at: -1 },
    { name: 'idx_ws_articles_status_category_updated' },
  );
  await ensureIndex(
    db,
    'automation_rules',
    { workspace_id: 1, trigger: 1, is_active: 1, deleted_at: 1, position: 1 },
    { name: 'idx_ws_automation_rules_lookup' },
  );
  await ensureIndex(
    db,
    'routing_rules',
    { workspace_id: 1, is_active: 1, deleted_at: 1, position: 1 },
    { name: 'idx_ws_routing_rules_lookup' },
  );
  await ensureIndex(
    db,
    'sla_policies',
    { workspace_id: 1, is_active: 1, deleted_at: 1 },
    { name: 'idx_ws_sla_policies_active' },
  );
  await ensureIndex(
    db,
    'notifications',
    { workspace_id: 1, user_id: 1, read_at: 1, created_at: -1 },
    { name: 'idx_ws_notifications_user_read' },
  );
  await ensureIndex(
    db,
    'audit_logs',
    { workspace_id: 1, created_at: -1 },
    { name: 'idx_ws_audit_logs_created' },
  );
  await ensureIndex(
    db,
    'domain_event_outbox',
    { workspace_id: 1, status: 1, next_attempt_at: 1 },
    { name: 'idx_ws_outbox_status_attempt' },
  );
}
