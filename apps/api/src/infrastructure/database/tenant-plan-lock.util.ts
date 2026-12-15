import { Types, type Connection } from 'mongoose';
import type { EntitlementValue } from '@kconnect/shared';

export interface ResourceLockSummary {
  lockedMembers: number;
  lockedTeams: number;
  lockedChannels: number;
  lockedRoutingRules: number;
  lockedSlaPolicies: number;
  lockedAutomationRules: number;
}

export interface ResourceRestoreSummary {
  restoredMembers: number;
  restoredTeams: number;
  restoredChannels: number;
  restoredRoutingRules: number;
  restoredSlaPolicies: number;
  restoredAutomationRules: number;
}

function numericLimit(val: EntitlementValue | undefined): number {
  return typeof val === 'number' ? val : 0;
}

/**
 * Lock-not-delete enforcement when a workspace downgrades or lapses to Free (T6.7.6, docs/17 §5).
 * - Excess active members (excluding owner, keeping oldest-created) are set to `disabled_by_plan`.
 * - Excess active teams, web_chat channels, routing rules, SLA policies, automation rules are set
 *   `is_active: false, locked_by_plan: true`. Zero records are deleted.
 */
export async function lockWorkspaceResourcesOverPlanLimits(
  connection: Connection,
  workspaceId: string,
  targetEntitlements: Record<string, EntitlementValue>,
): Promise<ResourceLockSummary> {
  const db = connection.db;
  if (!db) {
    return {
      lockedMembers: 0,
      lockedTeams: 0,
      lockedChannels: 0,
      lockedRoutingRules: 0,
      lockedSlaPolicies: 0,
      lockedAutomationRules: 0,
    };
  }

  const wsOid = new Types.ObjectId(workspaceId);
  const summary: ResourceLockSummary = {
    lockedMembers: 0,
    lockedTeams: 0,
    lockedChannels: 0,
    lockedRoutingRules: 0,
    lockedSlaPolicies: 0,
    lockedAutomationRules: 0,
  };

  // 1. Seats: keep owner + oldest active members up to seat limit; mark excess `disabled_by_plan`
  const seatLimit = numericLimit(targetEntitlements.seats);
  if (seatLimit >= 0) {
    const activeMembers = await db
      .collection('workspace_members')
      .find({ workspace_id: wsOid, status: 'active' })
      .sort({ created_at: 1 })
      .toArray();

    const owners = activeMembers.filter((m) => m.role === 'owner');
    const nonOwners = activeMembers.filter((m) => m.role !== 'owner');
    const allowedNonOwners = Math.max(0, seatLimit - owners.length);
    const toLock = nonOwners.slice(allowedNonOwners);
    if (toLock.length > 0) {
      const ids = toLock.map((m) => m._id);
      const res = await db
        .collection('workspace_members')
        .updateMany(
          { _id: { $in: ids }, workspace_id: wsOid },
          { $set: { status: 'disabled_by_plan', updated_at: new Date() } },
        );
      summary.lockedMembers = res.modifiedCount;
    }
  }

  async function lockCollectionExcess(
    collectionName: string,
    limit: number,
    extraFilter: Record<string, unknown> = {},
  ): Promise<number> {
    if (limit < 0) return 0; // -1 = unlimited
    const col = db!.collection(collectionName);
    const hasWsField = await col.findOne(
      { workspace_id: { $exists: true } },
      { projection: { _id: 1 } },
    );
    const filter = {
      is_active: true,
      deleted_at: null,
      ...extraFilter,
      ...(hasWsField ? { workspace_id: wsOid } : {}),
    };
    const docs = await col.find(filter).sort({ created_at: 1 }).toArray();
    const toLock = docs.slice(limit);
    if (toLock.length === 0) return 0;
    const res = await col.updateMany(
      { _id: { $in: toLock.map((d) => d._id) } },
      { $set: { is_active: false, locked_by_plan: true, updated_at: new Date() } },
    );
    return res.modifiedCount;
  }

  summary.lockedTeams = await lockCollectionExcess('teams', numericLimit(targetEntitlements.teams));
  summary.lockedChannels = await lockCollectionExcess(
    'channels',
    numericLimit(targetEntitlements.web_chat_channels),
    { type: 'web_chat' },
  );
  summary.lockedRoutingRules = await lockCollectionExcess(
    'routing_rules',
    numericLimit(targetEntitlements.routing_rules),
  );
  summary.lockedSlaPolicies = await lockCollectionExcess(
    'sla_policies',
    numericLimit(targetEntitlements.sla_policies),
  );
  summary.lockedAutomationRules = await lockCollectionExcess(
    'automation_rules',
    numericLimit(targetEntitlements.automation_rules),
  );

  return summary;
}

/**
 * Restores previously plan-locked resources when a workspace upgrades or reactivates (T6.7.6).
 */
export async function restorePlanLockedWorkspaceResources(
  connection: Connection,
  workspaceId: string,
): Promise<ResourceRestoreSummary> {
  const db = connection.db;
  if (!db) {
    return {
      restoredMembers: 0,
      restoredTeams: 0,
      restoredChannels: 0,
      restoredRoutingRules: 0,
      restoredSlaPolicies: 0,
      restoredAutomationRules: 0,
    };
  }

  const wsOid = new Types.ObjectId(workspaceId);
  const now = new Date();

  const memberRes = await db
    .collection('workspace_members')
    .updateMany(
      { workspace_id: wsOid, status: 'disabled_by_plan' },
      { $set: { status: 'active', updated_at: now } },
    );

  async function restoreCollection(collectionName: string): Promise<number> {
    const col = db!.collection(collectionName);
    const hasWsField = await col.findOne(
      { workspace_id: { $exists: true } },
      { projection: { _id: 1 } },
    );
    const res = await col.updateMany(
      {
        locked_by_plan: true,
        deleted_at: null,
        ...(hasWsField ? { workspace_id: wsOid } : {}),
      },
      { $set: { is_active: true, locked_by_plan: false, updated_at: now } },
    );
    return res.modifiedCount;
  }

  return {
    restoredMembers: memberRes.modifiedCount,
    restoredTeams: await restoreCollection('teams'),
    restoredChannels: await restoreCollection('channels'),
    restoredRoutingRules: await restoreCollection('routing_rules'),
    restoredSlaPolicies: await restoreCollection('sla_policies'),
    restoredAutomationRules: await restoreCollection('automation_rules'),
  };
}
