import {
  Types,
  type AnyBulkWriteOperation,
  type HydratedDocument,
  type Model,
  type PipelineStage,
  type QueryFilter,
  type QueryOptions,
  type UpdateQuery,
} from 'mongoose';
import { TenantContext } from '../../common/tenancy/tenant-context.util';

export interface TenantScopedDocumentBase {
  _id: Types.ObjectId;
  workspace_id: Types.ObjectId;
}

/**
 * Base repository for all tenant-owned MongoDB collections (S6.1 / T6.1.2, docs/17 §2).
 *
 * Injects `workspace_id` from AsyncLocalStorage `TenantContext` into every read, write,
 * count, aggregate, and bulkWrite operation, ignoring any caller-supplied `workspace_id`.
 * Throws `tenant_context_missing` whenever invoked outside a valid TenantContext.
 */
export abstract class TenantScopedRepository<TDoc extends TenantScopedDocumentBase> {
  protected constructor(protected readonly model: Model<TDoc>) {}

  protected requireWorkspaceObjectId(): Types.ObjectId {
    return new Types.ObjectId(TenantContext.requireWorkspaceId());
  }

  protected scopeFilter(filter: Record<string, unknown> = {}): QueryFilter<TDoc> {
    const workspaceId = this.requireWorkspaceObjectId();
    return {
      ...filter,
      workspace_id: workspaceId,
    };
  }

  protected sanitizeInsertPayload<T extends Record<string, unknown>>(
    input: T,
  ): Omit<T, 'workspace_id'> & { workspace_id: Types.ObjectId } {
    const workspaceId = this.requireWorkspaceObjectId();
    const copy: Record<string, unknown> = { ...input };
    delete copy.workspace_id;
    return {
      ...copy,
      workspace_id: workspaceId,
    } as Omit<T, 'workspace_id'> & { workspace_id: Types.ObjectId };
  }

  protected sanitizeUpdatePayload(update: UpdateQuery<TDoc>): UpdateQuery<TDoc> {
    if (!update || typeof update !== 'object') {
      return update;
    }
    if (Array.isArray(update)) {
      return [...(update as PipelineStage[])];
    }
    const copy: Record<string, unknown> = { ...(update as Record<string, unknown>) };
    delete copy.workspace_id;
    if (copy.$set && typeof copy.$set === 'object' && !Array.isArray(copy.$set)) {
      const setCopy = { ...(copy.$set as Record<string, unknown>) };
      delete setCopy.workspace_id;
      copy.$set = setCopy;
    }
    if (copy.$unset && typeof copy.$unset === 'object' && !Array.isArray(copy.$unset)) {
      const unsetCopy = { ...(copy.$unset as Record<string, unknown>) };
      delete unsetCopy.workspace_id;
      copy.$unset = unsetCopy;
    }
    return copy;
  }

  async findScoped(filter: Record<string, unknown> = {}, options?: QueryOptions<TDoc>) {
    return this.model.find(this.scopeFilter(filter), undefined, options).exec();
  }

  async findOneScoped(filter: Record<string, unknown>, options?: QueryOptions<TDoc>) {
    return this.model.findOne(this.scopeFilter(filter), undefined, options).exec();
  }

  async findByIdScoped(id: string | Types.ObjectId) {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    return this.model.findOne(this.scopeFilter({ _id: new Types.ObjectId(id) })).exec();
  }

  async createScoped(input: Record<string, unknown>): Promise<HydratedDocument<TDoc>> {
    const payload = this.sanitizeInsertPayload(input);
    const created = await this.model.create(payload as Parameters<Model<TDoc>['create']>[0]);
    return created as HydratedDocument<TDoc>;
  }

  async insertManyScoped(inputs: Record<string, unknown>[]): Promise<HydratedDocument<TDoc>[]> {
    const docs = inputs.map((item) => this.sanitizeInsertPayload(item));
    const inserted = await this.model.insertMany(docs);
    return inserted as unknown as HydratedDocument<TDoc>[];
  }

  async updateOneScoped(filter: Record<string, unknown>, update: UpdateQuery<TDoc>) {
    return this.model
      .updateOne(this.scopeFilter(filter), this.sanitizeUpdatePayload(update))
      .exec();
  }

  async findOneAndUpdateScoped(
    filter: Record<string, unknown>,
    update: UpdateQuery<TDoc>,
    options?: QueryOptions<TDoc>,
  ) {
    return this.model
      .findOneAndUpdate(this.scopeFilter(filter), this.sanitizeUpdatePayload(update), {
        returnDocument: 'after',
        ...options,
      })
      .exec();
  }

  async deleteOneScoped(filter: Record<string, unknown>) {
    return this.model.deleteOne(this.scopeFilter(filter)).exec();
  }

  async deleteManyScoped(filter: Record<string, unknown> = {}) {
    return this.model.deleteMany(this.scopeFilter(filter)).exec();
  }

  async countScoped(filter: Record<string, unknown> = {}): Promise<number> {
    return this.model.countDocuments(this.scopeFilter(filter)).exec();
  }

  async aggregateScoped<TResult = Record<string, unknown>>(
    pipeline: PipelineStage[],
  ): Promise<TResult[]> {
    const workspaceId = this.requireWorkspaceObjectId();
    return this.model
      .aggregate<TResult>([{ $match: { workspace_id: workspaceId } }, ...pipeline])
      .exec();
  }

  async bulkWriteScoped(ops: AnyBulkWriteOperation<TDoc>[]) {
    const workspaceId = this.requireWorkspaceObjectId();
    const scopedOps = ops.map((op) => {
      if ('insertOne' in op && op.insertOne) {
        const doc = { ...(op.insertOne.document as Record<string, unknown>) };
        delete doc.workspace_id;
        return {
          insertOne: {
            document: { ...doc, workspace_id: workspaceId },
          },
        };
      }
      if ('updateOne' in op && op.updateOne) {
        return {
          updateOne: {
            ...op.updateOne,
            filter: { ...op.updateOne.filter, workspace_id: workspaceId },
            update: this.sanitizeUpdatePayload(op.updateOne.update),
          },
        };
      }
      if ('updateMany' in op && op.updateMany) {
        return {
          updateMany: {
            ...op.updateMany,
            filter: { ...op.updateMany.filter, workspace_id: workspaceId },
            update: this.sanitizeUpdatePayload(op.updateMany.update),
          },
        };
      }
      if ('deleteOne' in op && op.deleteOne) {
        return {
          deleteOne: {
            ...op.deleteOne,
            filter: { ...op.deleteOne.filter, workspace_id: workspaceId },
          },
        };
      }
      if ('deleteMany' in op && op.deleteMany) {
        return {
          deleteMany: {
            ...op.deleteMany,
            filter: { ...op.deleteMany.filter, workspace_id: workspaceId },
          },
        };
      }
      return op;
    }) as AnyBulkWriteOperation<TDoc>[];

    return this.model.bulkWrite(scopedOps as Parameters<Model<TDoc>['bulkWrite']>[0]);
  }
}
