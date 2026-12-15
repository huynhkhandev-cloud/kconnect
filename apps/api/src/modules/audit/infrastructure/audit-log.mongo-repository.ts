import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted, type ClientSession } from 'mongoose';
import type { AuditLogRecord, CreateAuditLogInput } from '../domain/audit-log.entity';
import type {
  AuditLogRepository,
  CursorAuditLogsPage,
  ListAuditLogsFilter,
} from '../domain/audit-log.repository';
import { AuditLogDocument, type HydratedAuditLogDocument } from './schemas/audit-log.schema';

function mapAuditDoc(doc: HydratedAuditLogDocument): AuditLogRecord {
  return {
    id: doc._id.toHexString(),
    actorType: doc.actor_type,
    actorId: doc.actor_id ? doc.actor_id.toHexString() : null,
    action: doc.action,
    entityType: doc.entity_type,
    entityId: doc.entity_id ?? null,
    changes: {
      before: doc.changes?.before ?? null,
      after: doc.changes?.after ?? null,
    },
    ip: doc.ip ?? null,
    userAgent: doc.user_agent ?? null,
    requestId: doc.request_id ?? null,
    createdAt: doc.created_at,
  };
}

@Injectable()
export class AuditLogMongoRepository implements AuditLogRepository {
  constructor(
    @InjectModel(AuditLogDocument.name)
    private readonly model: Model<HydratedAuditLogDocument>,
  ) {}

  async create(input: CreateAuditLogInput, session?: ClientSession): Promise<AuditLogRecord> {
    const actorObjectId =
      input.actorId && Types.ObjectId.isValid(input.actorId)
        ? new Types.ObjectId(input.actorId)
        : null;

    const doc = new this.model({
      actor_type: input.actorType,
      actor_id: actorObjectId,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      changes: {
        before: input.changes?.before ?? null,
        after: input.changes?.after ?? null,
      },
      ip: input.ip ?? null,
      user_agent: input.userAgent ?? null,
      request_id: input.requestId ?? null,
    });

    await doc.save({ session });
    return mapAuditDoc(doc);
  }

  async findRecentByAction(action: string, limit = 20): Promise<AuditLogRecord[]> {
    const docs = await this.model.find({ action }).sort({ created_at: -1 }).limit(limit).exec();
    return docs.map(mapAuditDoc);
  }

  async listCursor(filter: ListAuditLogsFilter): Promise<CursorAuditLogsPage> {
    const query: Record<string, unknown> = {};
    if (filter.actorId && Types.ObjectId.isValid(filter.actorId)) {
      query.actor_id = new Types.ObjectId(filter.actorId);
    }
    if (filter.entityType) {
      query.entity_type = filter.entityType;
    }
    if (filter.entityId) {
      query.entity_id = filter.entityId;
    }
    if (filter.action) {
      query.action = filter.action;
    }
    if (filter.from || filter.to) {
      const range: Record<string, Date> = {};
      if (filter.from) range.$gte = filter.from;
      if (filter.to) range.$lte = filter.to;
      query.created_at = trusted(range);
    }
    if (filter.cursor && Types.ObjectId.isValid(filter.cursor)) {
      query._id = trusted({ $lt: new Types.ObjectId(filter.cursor) });
    }

    const docs = await this.model
      .find(query)
      .sort({ _id: -1 })
      .limit(filter.limit + 1)
      .exec();

    const hasMore = docs.length > filter.limit;
    const sliced = hasMore ? docs.slice(0, filter.limit) : docs;
    const items = sliced.map(mapAuditDoc);
    const last = items[items.length - 1];

    return {
      items,
      hasMore,
      nextCursor: hasMore && last ? last.id : null,
    };
  }
}
