import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import type { SavedViewEntity } from '../domain/saved-view.entity';
import type {
  CreateSavedViewData,
  SavedViewRepository,
  UpdateSavedViewData,
} from '../domain/saved-view.repository';
import { SavedView, type SavedViewDocument } from './schemas/saved-view.schema';

type SavedViewLean = SavedView & { _id: Types.ObjectId };

function toEntity(doc: SavedViewLean): SavedViewEntity {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    scope: doc.scope,
    ownerId: doc.owner_id ? doc.owner_id.toHexString() : null,
    teamId: doc.team_id ? doc.team_id.toHexString() : null,
    filters: doc.filters ?? {},
    position: doc.position,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class SavedViewMongoRepository implements SavedViewRepository {
  constructor(
    @InjectModel(SavedView.name)
    private readonly model: Model<SavedViewDocument>,
  ) {}

  async findVisibleForUser(
    userId: string,
    teamIds: string[],
    includeAll = false,
  ): Promise<SavedViewEntity[]> {
    const query: Record<string, unknown> = {};
    if (!includeAll) {
      const orClauses: Record<string, unknown>[] = [{ scope: 'global' }];
      if (Types.ObjectId.isValid(userId)) {
        orClauses.push({ scope: 'personal', owner_id: new Types.ObjectId(userId) });
      }
      const teamOids = teamIds
        .filter((id) => Types.ObjectId.isValid(id))
        .map((id) => new Types.ObjectId(id));
      if (teamOids.length > 0) {
        orClauses.push({ scope: 'team', team_id: trusted({ $in: teamOids }) });
      }
      query.$or = trusted(orClauses);
    }

    const docs = await this.model
      .find(query)
      .sort({ scope: 1, position: 1, name: 1 })
      .lean<SavedViewLean[]>()
      .exec();
    return docs.map(toEntity);
  }

  async findById(id: string): Promise<SavedViewEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.model.findById(new Types.ObjectId(id)).lean<SavedViewLean>().exec();
    return doc ? toEntity(doc) : null;
  }

  async create(data: CreateSavedViewData): Promise<SavedViewEntity> {
    const created = await this.model.create({
      name: data.name,
      scope: data.scope,
      owner_id: data.ownerId ? new Types.ObjectId(data.ownerId) : null,
      team_id: data.teamId ? new Types.ObjectId(data.teamId) : null,
      filters: data.filters,
      position: data.position,
    });
    return toEntity(created.toObject<SavedViewLean>());
  }

  async update(id: string, patch: UpdateSavedViewData): Promise<SavedViewEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const $set: Record<string, unknown> = {};
    if (patch.name !== undefined) $set.name = patch.name;
    if (patch.filters !== undefined) $set.filters = patch.filters;
    if (patch.position !== undefined) $set.position = patch.position;

    const doc = await this.model
      .findByIdAndUpdate(new Types.ObjectId(id), { $set }, { returnDocument: 'after' })
      .lean<SavedViewLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async delete(id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    const res = await this.model.deleteOne({ _id: new Types.ObjectId(id) }).exec();
    return res.deletedCount > 0;
  }
}
