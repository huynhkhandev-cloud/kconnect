import type { Db } from 'mongodb';
import type { mongo } from 'mongoose';
import {
  backfillWorkspaceIdsBatched,
  createWorkspacePrefixedIndexes,
  ensureDefaultWorkspaceAndMemberships,
} from '../src/infrastructure/database/tenant-migration.util';

/**
 * S6.3: Single-tenant -> Multi-tenant expand migration (docs/17-saas-multitenancy.md §8).
 * - Creates default workspace and maps existing users to workspace_members (idempotent).
 * - Backfills `workspace_id` across all tenant collections in batches with checkpoints.
 * - Creates workspace_id-prefixed compound indexes while retaining legacy indexes for rollback.
 */
export async function up(db: Db): Promise<void> {
  const mongooseDb = db as unknown as mongo.Db;
  const { workspaceId } = await ensureDefaultWorkspaceAndMemberships(mongooseDb);
  if (workspaceId) {
    await backfillWorkspaceIdsBatched(mongooseDb, workspaceId);
  }
  await createWorkspacePrefixedIndexes(mongooseDb);
}

export async function down(_db: Db): Promise<void> {
  // Expand -> migrate -> contract policy retains workspace_id fields and indexes on rollback.
  // Rollback is executed by setting FEATURE_MULTI_TENANT=false (docs/14-deployment.md §10.2).
}
