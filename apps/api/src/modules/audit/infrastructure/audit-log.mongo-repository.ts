import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { AuditLogRecord, CreateAuditLogInput } from '../domain/audit-log.entity';
import type { AuditLogRepository } from '../domain/audit-log.repository';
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

  async create(input: CreateAuditLogInput): Promise<AuditLogRecord> {
    const actorObjectId =
      input.actorId && Types.ObjectId.isValid(input.actorId)
        ? new Types.ObjectId(input.actorId)
        : null;

    const doc = await this.model.create({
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

    return mapAuditDoc(doc);
  }

  async findRecentByAction(action: string, limit = 20): Promise<AuditLogRecord[]> {
    const docs = await this.model.find({ action }).sort({ created_at: -1 }).limit(limit).exec();
    return docs.map(mapAuditDoc);
  }
}
