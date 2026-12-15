import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import type { CategoryEntity } from '../domain/category.entity';
import type {
  CategoryRepository,
  CreateCategoryData,
  UpdateCategoryData,
} from '../domain/category.repository';
import { Category, type CategoryDocument } from './category.schema';

type CategoryLean = Category & { _id: Types.ObjectId };

function toEntity(doc: CategoryLean): CategoryEntity {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    slug: doc.slug,
    parentId: doc.parent_id ? doc.parent_id.toHexString() : null,
    depth: doc.depth,
    defaultTeamId: doc.default_team_id ? doc.default_team_id.toHexString() : null,
    position: doc.position,
    isActive: doc.is_active,
    deletedAt: doc.deleted_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class CategoryMongoRepository implements CategoryRepository {
  constructor(
    @InjectModel(Category.name)
    private readonly model: Model<CategoryDocument>,
  ) {}

  async findAll(includeInactive = false): Promise<CategoryEntity[]> {
    const filter: Record<string, unknown> = { deleted_at: null };
    if (!includeInactive) {
      filter.is_active = true;
    }
    const docs = await this.model
      .find(filter)
      .sort({ depth: 1, position: 1, name: 1 })
      .lean<CategoryLean[]>()
      .exec();
    return docs.map(toEntity);
  }

  async findById(id: string): Promise<CategoryEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const doc = await this.model
      .findOne({ _id: new Types.ObjectId(id), deleted_at: null })
      .lean<CategoryLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async findByParentAndSlug(parentId: string | null, slug: string): Promise<CategoryEntity | null> {
    const parentObjId =
      parentId && Types.ObjectId.isValid(parentId) ? new Types.ObjectId(parentId) : null;
    const doc = await this.model
      .findOne({ parent_id: parentObjId, slug: slug.toLowerCase(), deleted_at: null })
      .lean<CategoryLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async findChildren(parentId: string): Promise<CategoryEntity[]> {
    if (!Types.ObjectId.isValid(parentId)) {
      return [];
    }
    const docs = await this.model
      .find({ parent_id: new Types.ObjectId(parentId), deleted_at: null })
      .sort({ position: 1, name: 1 })
      .lean<CategoryLean[]>()
      .exec();
    return docs.map(toEntity);
  }

  async create(data: CreateCategoryData): Promise<CategoryEntity> {
    try {
      const created = await this.model.create({
        name: data.name,
        slug: data.slug.toLowerCase(),
        parent_id: data.parentId ? new Types.ObjectId(data.parentId) : null,
        depth: data.depth,
        default_team_id: data.defaultTeamId ? new Types.ObjectId(data.defaultTeamId) : null,
        position: data.position,
        is_active: data.isActive,
        deleted_at: null,
      });
      return toEntity(created.toObject<CategoryLean>());
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new AppError(
          'duplicate_resource',
          `Category slug "${data.slug}" already exists under this parent`,
        );
      }
      throw err;
    }
  }

  async update(id: string, patch: UpdateCategoryData): Promise<CategoryEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const setPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) setPatch.name = patch.name;
    if (patch.slug !== undefined) setPatch.slug = patch.slug.toLowerCase();
    if (patch.parentId !== undefined) {
      setPatch.parent_id = patch.parentId ? new Types.ObjectId(patch.parentId) : null;
    }
    if (patch.depth !== undefined) setPatch.depth = patch.depth;
    if (patch.defaultTeamId !== undefined) {
      setPatch.default_team_id = patch.defaultTeamId
        ? new Types.ObjectId(patch.defaultTeamId)
        : null;
    }
    if (patch.position !== undefined) setPatch.position = patch.position;
    if (patch.isActive !== undefined) setPatch.is_active = patch.isActive;

    try {
      const doc = await this.model
        .findOneAndUpdate(
          { _id: new Types.ObjectId(id), deleted_at: null },
          { $set: setPatch },
          { returnDocument: 'after' },
        )
        .lean<CategoryLean>()
        .exec();
      return doc ? toEntity(doc) : null;
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new AppError(
          'duplicate_resource',
          'Category slug already exists under the target parent',
        );
      }
      throw err;
    }
  }

  async bulkUpdateHierarchy(
    updates: Array<{ id: string; parentId: string | null; depth: number; position: number }>,
  ): Promise<void> {
    if (updates.length === 0) {
      return;
    }
    await this.model.bulkWrite(
      updates.map((item) => ({
        updateOne: {
          filter: { _id: new Types.ObjectId(item.id), deleted_at: null },
          update: {
            $set: {
              parent_id: item.parentId ? new Types.ObjectId(item.parentId) : null,
              depth: item.depth,
              position: item.position,
            },
          },
        },
      })),
    );
  }

  async softDelete(id: string, deletedAt: Date): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) {
      return false;
    }
    const res = await this.model
      .updateOne(
        { _id: new Types.ObjectId(id), deleted_at: null },
        { $set: { deleted_at: deletedAt, is_active: false } },
      )
      .exec();
    return res.modifiedCount > 0;
  }
}
