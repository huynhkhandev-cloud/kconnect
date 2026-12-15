import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import type { TagEntity } from '../domain/tag.entity';
import type { CreateTagData, TagRepository, UpdateTagData } from '../domain/tag.repository';
import { Tag, type TagDocument } from './tag.schema';

type TagLean = Tag & { _id: Types.ObjectId };

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toEntity(doc: TagLean): TagEntity {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    slug: doc.slug,
    color: doc.color,
    isActive: doc.is_active,
    deletedAt: doc.deleted_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class TagMongoRepository implements TagRepository {
  constructor(
    @InjectModel(Tag.name)
    private readonly model: Model<TagDocument>,
  ) {}

  async findAll(filter?: { q?: string; includeInactive?: boolean }): Promise<TagEntity[]> {
    const query: Record<string, unknown> = { deleted_at: null };
    if (!filter?.includeInactive) {
      query.is_active = true;
    }
    if (filter?.q && filter.q.trim().length > 0) {
      const pattern = new RegExp(escapeRegex(filter.q.trim()), 'i');
      query.$or = trusted([{ name: pattern }, { slug: pattern }]);
    }
    const docs = await this.model.find(query).sort({ name: 1 }).lean<TagLean[]>().exec();
    return docs.map(toEntity);
  }

  async findById(id: string): Promise<TagEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const doc = await this.model
      .findOne({ _id: new Types.ObjectId(id), deleted_at: null })
      .lean<TagLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async findByIds(ids: string[]): Promise<TagEntity[]> {
    const objectIds = ids
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    if (objectIds.length === 0) {
      return [];
    }
    const docs = await this.model
      .find({ _id: trusted({ $in: objectIds }), deleted_at: null })
      .lean<TagLean[]>()
      .exec();
    return docs.map(toEntity);
  }

  async findBySlug(slug: string): Promise<TagEntity | null> {
    const doc = await this.model
      .findOne({ slug: slug.toLowerCase(), deleted_at: null })
      .lean<TagLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async create(data: CreateTagData): Promise<TagEntity> {
    try {
      const created = await this.model.create({
        name: data.name,
        slug: data.slug.toLowerCase(),
        color: data.color,
        is_active: data.isActive,
        deleted_at: null,
      });
      return toEntity(created.toObject<TagLean>());
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new AppError('duplicate_resource', `Tag slug "${data.slug}" already exists`);
      }
      throw err;
    }
  }

  async update(id: string, patch: UpdateTagData): Promise<TagEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const setPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) setPatch.name = patch.name;
    if (patch.slug !== undefined) setPatch.slug = patch.slug.toLowerCase();
    if (patch.color !== undefined) setPatch.color = patch.color;
    if (patch.isActive !== undefined) setPatch.is_active = patch.isActive;

    try {
      const doc = await this.model
        .findOneAndUpdate(
          { _id: new Types.ObjectId(id), deleted_at: null },
          { $set: setPatch },
          { returnDocument: 'after' },
        )
        .lean<TagLean>()
        .exec();
      return doc ? toEntity(doc) : null;
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new AppError('duplicate_resource', `Tag slug "${patch.slug ?? ''}" already exists`);
      }
      throw err;
    }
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
