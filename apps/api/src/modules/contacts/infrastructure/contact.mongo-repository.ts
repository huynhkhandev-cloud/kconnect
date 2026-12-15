import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, trusted, Types } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import { applySoftDeleteFilter } from '../../../infrastructure/database/base-repository.util';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import {
  EMPTY_CONTACT_CONTEXT,
  normalizeContactEmail,
  type ContactContextEntity,
  type ContactEntity,
  type CreateContactRecordInput,
  type ListContactsFilter,
  type PaginatedContactsResult,
  type UpdateContactRecordInput,
} from '../domain/contact.entity';
import type { ContactRepository } from '../domain/contact.repository';
import { mapContactDocToEntity } from './contact.mapper';
import { ContactDocument, HydratedContactDocument } from './schemas/contact.schema';

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toContextDocument(ctx: ContactContextEntity) {
  return {
    page_url: ctx.pageUrl,
    referrer: ctx.referrer,
    user_agent: ctx.userAgent,
    ip_hash: ctx.ipHash,
    country: ctx.country,
    device_type: ctx.deviceType,
  };
}

@Injectable()
export class ContactMongoRepository implements ContactRepository {
  constructor(
    @InjectModel(ContactDocument.name)
    private readonly contactModel: Model<HydratedContactDocument>,
  ) {}

  async create(input: CreateContactRecordInput): Promise<ContactEntity> {
    try {
      const doc = await this.contactModel.create({
        external_id: input.externalId ?? null,
        name: input.name ?? null,
        email: normalizeContactEmail(input.email),
        phone: input.phone ?? null,
        avatar_url: input.avatarUrl ?? null,
        visitor_ids: input.visitorIds ? Array.from(new Set(input.visitorIds)) : [],
        is_identity_verified: input.isIdentityVerified ?? false,
        locale: input.locale ?? null,
        custom_fields: input.customFields ? { ...input.customFields } : {},
        tag_ids: (input.tagIds ?? []).filter(isValidObjectId).map((id) => new Types.ObjectId(id)),
        notes: input.notes ?? '',
        last_seen_at: input.lastSeenAt ?? new Date(),
        last_context: toContextDocument(input.lastContext ?? EMPTY_CONTACT_CONTEXT),
      });
      return mapContactDocToEntity(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError('duplicate_resource', 'A contact with this external_id already exists');
      }
      throw err;
    }
  }

  async findById(id: string): Promise<ContactEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const doc = await this.contactModel
      .findOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }))
      .exec();
    return doc ? mapContactDocToEntity(doc) : null;
  }

  async findByIds(ids: string[]): Promise<ContactEntity[]> {
    const objectIds = ids.filter(isValidObjectId).map((id) => new Types.ObjectId(id));
    if (objectIds.length === 0) {
      return [];
    }
    const docs = await this.contactModel
      .find(applySoftDeleteFilter({ _id: trusted({ $in: objectIds }) }))
      .exec();
    return docs.map(mapContactDocToEntity);
  }

  async findByVisitorId(visitorId: string): Promise<ContactEntity | null> {
    const trimmed = visitorId.trim();
    if (!trimmed) {
      return null;
    }
    const doc = await this.contactModel
      .findOne(
        applySoftDeleteFilter({
          visitor_ids: trimmed,
          merged_into_contact_id: null,
        }),
      )
      .exec();
    return doc ? mapContactDocToEntity(doc) : null;
  }

  async findByExternalId(externalId: string): Promise<ContactEntity | null> {
    const trimmed = externalId.trim();
    if (!trimmed) {
      return null;
    }
    const doc = await this.contactModel
      .findOne(
        applySoftDeleteFilter({
          external_id: trimmed,
          merged_into_contact_id: null,
        }),
      )
      .exec();
    return doc ? mapContactDocToEntity(doc) : null;
  }

  async findByEmail(
    email: string,
    options?: { verifiedOnly?: boolean },
  ): Promise<ContactEntity | null> {
    const normalized = normalizeContactEmail(email);
    if (!normalized) {
      return null;
    }
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      email: normalized,
      merged_into_contact_id: null,
    });
    if (options?.verifiedOnly) {
      filter.is_identity_verified = true;
    }
    const doc = await this.contactModel.findOne(filter).sort({ created_at: 1 }).exec();
    return doc ? mapContactDocToEntity(doc) : null;
  }

  async list(filter: ListContactsFilter): Promise<PaginatedContactsResult> {
    const query: Record<string, unknown> = applySoftDeleteFilter({
      merged_into_contact_id: null,
    });

    if (filter.email) {
      query.email = normalizeContactEmail(filter.email);
    }
    if (filter.externalId) {
      query.external_id = filter.externalId.trim();
    }
    if (filter.tagIds && filter.tagIds.length > 0) {
      const validTags = filter.tagIds.filter(isValidObjectId).map((id) => new Types.ObjectId(id));
      if (validTags.length > 0) {
        query.tag_ids = trusted({ $in: validTags });
      }
    }
    if (filter.q && filter.q.trim().length > 0) {
      const safePattern = new RegExp(escapeRegexLiteral(filter.q.trim()), 'i');
      query.$or = trusted([
        { name: safePattern },
        { email: safePattern },
        { phone: safePattern },
        { external_id: safePattern },
      ]);
    }

    const skip = (filter.page - 1) * filter.limit;
    const [docs, total] = await Promise.all([
      this.contactModel
        .find(query)
        .sort({ last_seen_at: -1, _id: -1 })
        .skip(skip)
        .limit(filter.limit)
        .exec(),
      this.contactModel.countDocuments(query).exec(),
    ]);

    return {
      items: docs.map(mapContactDocToEntity),
      total,
      page: filter.page,
      limit: filter.limit,
    };
  }

  async update(id: string, patch: UpdateContactRecordInput): Promise<ContactEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const $set: Record<string, unknown> = {};
    if (patch.externalId !== undefined) $set.external_id = patch.externalId;
    if (patch.name !== undefined) $set.name = patch.name;
    if (patch.email !== undefined) $set.email = normalizeContactEmail(patch.email);
    if (patch.phone !== undefined) $set.phone = patch.phone;
    if (patch.avatarUrl !== undefined) $set.avatar_url = patch.avatarUrl;
    if (patch.isIdentityVerified !== undefined) {
      $set.is_identity_verified = patch.isIdentityVerified;
    }
    if (patch.locale !== undefined) $set.locale = patch.locale;
    if (patch.customFields !== undefined) $set.custom_fields = { ...patch.customFields };
    if (patch.tagIds !== undefined) {
      $set.tag_ids = patch.tagIds.filter(isValidObjectId).map((tagId) => new Types.ObjectId(tagId));
    }
    if (patch.notes !== undefined) $set.notes = patch.notes;
    if (patch.lastSeenAt !== undefined) $set.last_seen_at = patch.lastSeenAt;
    if (patch.lastContext !== undefined) $set.last_context = toContextDocument(patch.lastContext);
    if (patch.lastAgentId !== undefined) {
      $set.last_agent_id = patch.lastAgentId ? new Types.ObjectId(patch.lastAgentId) : null;
    }
    if (patch.isBlocked !== undefined) $set.is_blocked = patch.isBlocked;

    try {
      const doc = await this.contactModel
        .findOneAndUpdate(
          applySoftDeleteFilter({ _id: new Types.ObjectId(id) }),
          { $set },
          { returnDocument: 'after' },
        )
        .exec();
      return doc ? mapContactDocToEntity(doc) : null;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError('duplicate_resource', 'A contact with this external_id already exists');
      }
      throw err;
    }
  }

  async addVisitorIds(id: string, visitorIds: string[]): Promise<ContactEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const unique = Array.from(new Set(visitorIds.map((v) => v.trim()).filter(Boolean)));
    if (unique.length === 0) {
      return this.findById(id);
    }
    const doc = await this.contactModel
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: new Types.ObjectId(id) }),
        { $addToSet: { visitor_ids: { $each: unique } } },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? mapContactDocToEntity(doc) : null;
  }

  async markMergedInto(sourceContactId: string, targetContactId: string): Promise<boolean> {
    if (!isValidObjectId(sourceContactId) || !isValidObjectId(targetContactId)) {
      return false;
    }
    const res = await this.contactModel
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(sourceContactId) }), {
        $set: {
          merged_into_contact_id: new Types.ObjectId(targetContactId),
          external_id: null,
        },
      })
      .exec();
    return res.modifiedCount === 1;
  }

  async incrementTicketCount(
    id: string,
    delta: number,
    lastAgentId?: string | null,
  ): Promise<void> {
    if (!isValidObjectId(id)) {
      return;
    }
    const update: Record<string, unknown> = {
      $inc: { ticket_count: delta },
    };
    if (lastAgentId !== undefined) {
      update.$set = {
        last_agent_id: lastAgentId ? new Types.ObjectId(lastAgentId) : null,
      };
    }
    await this.contactModel
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }), update)
      .exec();
  }

  async softDelete(id: string, deletedAt: Date): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }
    const res = await this.contactModel
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }), {
        $set: { deleted_at: deletedAt },
      })
      .exec();
    return res.modifiedCount === 1;
  }

  async findIdsByQuery(q: string, limit = 50): Promise<string[]> {
    const trimmed = q.trim();
    if (!trimmed) return [];
    const safeRegex = new RegExp(escapeRegexLiteral(trimmed), 'i');
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      $or: trusted([{ name: safeRegex }, { email: safeRegex }, { phone: safeRegex }]),
    });
    const docs = await this.contactModel.find(filter).select({ _id: 1 }).limit(limit).exec();
    return docs.map((d) => d._id.toHexString());
  }
}
