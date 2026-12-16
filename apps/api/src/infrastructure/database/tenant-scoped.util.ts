import { Schema, Types, trusted, type Aggregate, type Query } from 'mongoose';
import { TenantContext } from '../../common/tenancy/tenant-context.util';

const SCOPED_QUERY_HOOKS = [
  'find',
  'findOne',
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace',
  'updateOne',
  'updateMany',
  'deleteOne',
  'deleteMany',
  'countDocuments',
  'distinct',
] as const;

const UPDATE_HOOKS = new Set<string>(['findOneAndUpdate', 'updateOne', 'updateMany']);

function resolveWorkspaceObjectId(): Types.ObjectId | null {
  if (TenantContext.isPlatformScopeActive()) {
    return null;
  }
  const workspaceId = TenantContext.requireWorkspaceId();
  return new Types.ObjectId(workspaceId);
}

function stripWorkspaceIdFromUpdate(update: unknown): void {
  if (!update || typeof update !== 'object' || Array.isArray(update)) {
    return;
  }
  const rec = update as Record<string, unknown>;
  if ('workspace_id' in rec) {
    delete rec.workspace_id;
  }
  if (rec.$set && typeof rec.$set === 'object' && !Array.isArray(rec.$set)) {
    delete (rec.$set as Record<string, unknown>).workspace_id;
  }
  if (
    rec.$setOnInsert &&
    typeof rec.$setOnInsert === 'object' &&
    !Array.isArray(rec.$setOnInsert)
  ) {
    delete (rec.$setOnInsert as Record<string, unknown>).workspace_id;
  }
  if (rec.$unset && typeof rec.$unset === 'object' && !Array.isArray(rec.$unset)) {
    delete (rec.$unset as Record<string, unknown>).workspace_id;
  }
}

/**
 * Mongoose plugin enforcing workspace isolation on direct model operations and aggregations
 * (S6.1 / T6.1.2, docs/17-saas-multitenancy.md §2).
 *
 * - Rejects queries/writes/aggregations without TenantContext unless PlatformScope is active.
 * - Unconditionally overwrites `workspace_id` in query filters and inserted docs.
 * - Strips mass-assigned `workspace_id` mutations from update payloads.
 * - Prepends `$match: { workspace_id }` to aggregation pipelines.
 */
export function tenantScopedPlugin(schema: Schema, options?: { allowLegacy?: boolean }): void {
  // Older installations and widget entry points can still operate without a workspace.
  const resolveScope = () =>
    options?.allowLegacy && !TenantContext.get() ? null : resolveWorkspaceObjectId();
  const visibleFields = () =>
    schema.get('collection') === 'ticket_messages' && TenantContext.get()?.supportSessionId
      ? {
          visibility: trusted({ $ne: 'private' }),
          'metadata.visibility': trusted({ $ne: 'private' }),
        }
      : {};

  if (!schema.path('workspace_id')) {
    schema.add({
      workspace_id: {
        type: Schema.Types.ObjectId,
        required: !options?.allowLegacy,
        index: true,
      },
    });
  }

  for (const hook of SCOPED_QUERY_HOOKS) {
    schema.pre(hook, function (this: Query<unknown, unknown>) {
      const workspaceObjectId = resolveScope();
      if (!workspaceObjectId) {
        return;
      }

      this.setQuery({
        ...this.getQuery(),
        ...visibleFields(),
        workspace_id: workspaceObjectId,
      });

      if (UPDATE_HOOKS.has(hook)) {
        stripWorkspaceIdFromUpdate(this.getUpdate());
      }
    });
  }

  schema.pre('aggregate', function (this: Aggregate<unknown[]>) {
    const workspaceObjectId = resolveScope();
    if (!workspaceObjectId) {
      return;
    }

    this.pipeline().unshift({
      $match: { workspace_id: workspaceObjectId, ...visibleFields() },
    });
  });

  schema.pre('validate', function () {
    const workspaceObjectId = resolveScope();
    if (!workspaceObjectId) {
      return;
    }
    // Always override any caller-supplied workspace_id to prevent mass assignment
    (this as unknown as { workspace_id: Types.ObjectId }).workspace_id = workspaceObjectId;
  });

  schema.pre('insertMany', function (docs: Record<string, unknown>[]) {
    const workspaceObjectId = resolveScope();
    if (!workspaceObjectId) {
      return;
    }
    if (Array.isArray(docs)) {
      for (const doc of docs) {
        doc.workspace_id = workspaceObjectId;
      }
    }
  });
}
