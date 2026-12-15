import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import type { CannedResponseEntity } from '../domain/canned-response.entity';
import type {
  CannedResponseRepository,
  CreateCannedResponseInput,
  ListCannedResponsesFilter,
  UpdateCannedResponseInput,
} from '../domain/canned-response.repository';
import { CannedResponse, type CannedResponseDocument } from './canned-response.schema';

type CannedLean = CannedResponse & { _id: Types.ObjectId };

function toEntity(doc: CannedLean): CannedResponseEntity {
  return {
    id: doc._id.toHexString(),
    shortcut: doc.shortcut,
    title: doc.title,
    content: doc.content,
    scope: doc.scope,
    teamId: doc.team_id ? doc.team_id.toHexString() : null,
    ownerId: doc.owner_id ? doc.owner_id.toHexString() : null,
    ownerKey: doc.owner_key,
    isActive: doc.is_active,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class CannedResponseMongoRepository implements CannedResponseRepository {
  constructor(
    @InjectModel(CannedResponse.name)
    private readonly model: Model<CannedResponseDocument>,
  ) {}

  async create(input: CreateCannedResponseInput): Promise<CannedResponseEntity> {
    try {
      const created = await this.model.create({
        shortcut: input.shortcut.toLowerCase(),
        title: input.title,
        content: input.content,
        scope: input.scope,
        team_id: input.teamId ? new Types.ObjectId(input.teamId) : null,
        owner_id: input.ownerId ? new Types.ObjectId(input.ownerId) : null,
        owner_key: input.ownerKey,
        is_active: input.isActive,
      });
      return toEntity(created.toObject<CannedLean>());
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new AppError(
          'duplicate_resource',
          `Shortcut "/${input.shortcut}" already exists in this scope`,
        );
      }
      throw err;
    }
  }

  async findById(id: string): Promise<CannedResponseEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const doc = await this.model.findById(new Types.ObjectId(id)).lean<CannedLean>().exec();
    return doc ? toEntity(doc) : null;
  }

  async listVisible(filter: ListCannedResponsesFilter): Promise<CannedResponseEntity[]> {
    const visibilityClauses: Record<string, unknown>[] = [
      { scope: 'global' },
      { scope: 'personal', owner_id: new Types.ObjectId(filter.ownerUserId) },
    ];

    if (filter.allowedTeamIds === 'all') {
      visibilityClauses.push({ scope: 'team' });
    } else if (filter.allowedTeamIds.length > 0) {
      visibilityClauses.push({
        scope: 'team',
        team_id: trusted({ $in: filter.allowedTeamIds.map((id) => new Types.ObjectId(id)) }),
      });
    }

    const andClauses: Record<string, unknown>[] = [{ $or: trusted(visibilityClauses) }];

    if (!filter.includeInactive) {
      andClauses.push({ is_active: true });
    }
    if (filter.scope) {
      andClauses.push({ scope: filter.scope });
    }
    if (filter.teamId && Types.ObjectId.isValid(filter.teamId)) {
      andClauses.push({ team_id: new Types.ObjectId(filter.teamId) });
    }
    if (filter.q && filter.q.trim().length > 0) {
      const pattern = new RegExp(escapeRegex(filter.q.trim()), 'i');
      andClauses.push({
        $or: trusted([{ shortcut: pattern }, { title: pattern }, { content: pattern }]),
      });
    }

    const docs = await this.model
      .find({ $and: trusted(andClauses) })
      .sort({ scope: 1, shortcut: 1 })
      .limit(200)
      .lean<CannedLean[]>()
      .exec();

    return docs.map(toEntity);
  }

  async update(id: string, patch: UpdateCannedResponseInput): Promise<CannedResponseEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const setPatch: Record<string, unknown> = {};
    if (patch.shortcut !== undefined) setPatch.shortcut = patch.shortcut.toLowerCase();
    if (patch.title !== undefined) setPatch.title = patch.title;
    if (patch.content !== undefined) setPatch.content = patch.content;
    if (patch.isActive !== undefined) setPatch.is_active = patch.isActive;

    try {
      const doc = await this.model
        .findByIdAndUpdate(new Types.ObjectId(id), { $set: setPatch }, { returnDocument: 'after' })
        .lean<CannedLean>()
        .exec();
      return doc ? toEntity(doc) : null;
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new AppError(
          'duplicate_resource',
          `Shortcut "/${patch.shortcut ?? ''}" already exists in this scope`,
        );
      }
      throw err;
    }
  }

  async delete(id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) {
      return false;
    }
    const res = await this.model.deleteOne({ _id: new Types.ObjectId(id) }).exec();
    return res.deletedCount > 0;
  }
}
