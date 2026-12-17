import { Types, type Connection } from 'mongoose';

interface GaugeCollectionSpec {
  collection: string;
  baseFilter: Record<string, unknown>;
  alwaysStrictWorkspace?: boolean;
  sumFieldBytesToMb?: string;
}

const GAUGE_SPECS: Record<string, GaugeCollectionSpec> = {
  seats: {
    collection: 'workspace_members',
    baseFilter: { status: 'active' },
    alwaysStrictWorkspace: true,
  },
  teams: {
    collection: 'teams',
    baseFilter: { is_active: true, deleted_at: null },
  },
  web_chat_channels: {
    collection: 'channels',
    baseFilter: { type: 'web_chat', is_active: true, deleted_at: null },
  },
  routing_rules: {
    collection: 'routing_rules',
    baseFilter: { is_active: true, deleted_at: null },
  },
  sla_policies: {
    collection: 'sla_policies',
    baseFilter: { is_active: true, deleted_at: null },
  },
  automation_rules: {
    collection: 'automation_rules',
    baseFilter: { is_active: true, deleted_at: null },
  },
  custom_fields: {
    collection: 'custom_field_definitions',
    baseFilter: { is_active: true, deleted_at: null },
  },
  canned_responses: {
    collection: 'canned_responses',
    baseFilter: { deleted_at: null },
  },
  storage_mb: {
    collection: 'attachments',
    baseFilter: { deleted_at: null },
    alwaysStrictWorkspace: true,
    sumFieldBytesToMb: 'size_bytes',
  },
  social_channel_accounts: {
    collection: 'channel_accounts',
    baseFilter: { kind: { $in: ['facebook_page', 'zalo_oa'] }, status: { $ne: 'disconnected' } },
    alwaysStrictWorkspace: true,
  },
  personal_channel_accounts: {
    collection: 'channel_accounts',
    baseFilter: {
      kind: { $in: ['zalo_personal', 'facebook_personal'] },
      status: { $ne: 'disconnected' },
    },
    alwaysStrictWorkspace: true,
  },
  ai_knowledge_docs: {
    collection: 'knowledge_documents',
    baseFilter: {},
    alwaysStrictWorkspace: true,
  },
  cdp_records: {
    collection: 'customers',
    baseFilter: { status: 'active' },
    alwaysStrictWorkspace: true,
  },
  cdp_custom_fields: {
    collection: 'cdp_field_definitions',
    baseFilter: { deleted_at: null },
    alwaysStrictWorkspace: true,
  },
  cdp_filterable_fields: {
    collection: 'cdp_field_definitions',
    baseFilter: { deleted_at: null, is_filterable: true },
    alwaysStrictWorkspace: true,
  },
  sending_domains: {
    collection: 'sending_domains',
    baseFilter: {},
    alwaysStrictWorkspace: true,
  },
};

/**
 * Measures live workspace gauges directly from MongoDB collections (T6.6.1).
 * Uses strict `workspace_id` filtering on multi-tenant collections, and safely falls back
 * when a legacy collection has not yet been backfilled in single-tenant mode.
 */
export async function measureWorkspaceGaugeFromDb(
  connection: Connection,
  workspaceId: string,
  featureKey: string,
): Promise<number> {
  const db = connection.db;
  if (!db) {
    return 0;
  }

  const spec = GAUGE_SPECS[featureKey];
  if (!spec) {
    return 0;
  }

  const wsOid = new Types.ObjectId(workspaceId);
  const col = db.collection(spec.collection);

  let workspaceFilter: Record<string, unknown> = { workspace_id: wsOid };
  if (!spec.alwaysStrictWorkspace) {
    const hasAnyWorkspaceScopedDoc = await col.findOne(
      { workspace_id: { $exists: true } },
      { projection: { _id: 1 } },
    );
    if (!hasAnyWorkspaceScopedDoc) {
      workspaceFilter = {};
    }
  }

  const filter = {
    ...spec.baseFilter,
    ...workspaceFilter,
  };

  if (spec.sumFieldBytesToMb) {
    const agg = await col
      .aggregate<{ totalBytes: number }>([
        { $match: filter },
        {
          $group: {
            _id: null,
            totalBytes: { $sum: { $ifNull: ['$' + spec.sumFieldBytesToMb, '$size'] } },
          },
        },
      ])
      .toArray();
    const totalBytes = agg[0]?.totalBytes ?? 0;
    return totalBytes / (1024 * 1024);
  }

  return col.countDocuments(filter);
}
