import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { CustomFieldEntityType } from '@kconnect/shared';
import { Model, Types } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import type { CustomFieldDefinitionEntity } from '../domain/custom-field.entity';
import type {
  CreateCustomFieldData,
  CustomFieldRepository,
  UpdateCustomFieldData,
} from '../domain/custom-field.repository';
import { CustomFieldDefinition, type CustomFieldDefinitionDocument } from './custom-field.schema';

type CustomFieldLean = CustomFieldDefinition & { _id: Types.ObjectId };

function toEntity(doc: CustomFieldLean): CustomFieldDefinitionEntity {
  return {
    id: doc._id.toHexString(),
    entity: doc.entity,
    key: doc.key,
    label: doc.label,
    type: doc.type,
    options: [...doc.options],
    isRequired: doc.is_required,
    isRequiredOnResolve: doc.is_required_on_resolve,
    position: doc.position,
    isActive: doc.is_active,
    deletedAt: doc.deleted_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class CustomFieldMongoRepository implements CustomFieldRepository {
  constructor(
    @InjectModel(CustomFieldDefinition.name)
    private readonly model: Model<CustomFieldDefinitionDocument>,
  ) {}

  async findAll(filter?: {
    entity?: CustomFieldEntityType;
    includeInactive?: boolean;
  }): Promise<CustomFieldDefinitionEntity[]> {
    const query: Record<string, unknown> = { deleted_at: null };
    if (filter?.entity) {
      query.entity = filter.entity;
    }
    if (!filter?.includeInactive) {
      query.is_active = true;
    }
    const docs = await this.model
      .find(query)
      .sort({ entity: 1, position: 1, key: 1 })
      .lean<CustomFieldLean[]>()
      .exec();
    return docs.map(toEntity);
  }

  async findById(id: string): Promise<CustomFieldDefinitionEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const doc = await this.model
      .findOne({ _id: new Types.ObjectId(id), deleted_at: null })
      .lean<CustomFieldLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async findByEntityAndKey(
    entity: CustomFieldEntityType,
    key: string,
  ): Promise<CustomFieldDefinitionEntity | null> {
    const doc = await this.model
      .findOne({ entity, key, deleted_at: null })
      .lean<CustomFieldLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async create(data: CreateCustomFieldData): Promise<CustomFieldDefinitionEntity> {
    try {
      const created = await this.model.create({
        entity: data.entity,
        key: data.key,
        label: data.label,
        type: data.type,
        options: data.options,
        is_required: data.isRequired,
        is_required_on_resolve: data.isRequiredOnResolve,
        position: data.position,
        is_active: data.isActive,
        deleted_at: null,
      });
      return toEntity(created.toObject<CustomFieldLean>());
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new AppError(
          'duplicate_resource',
          `Custom field "${data.key}" already exists for ${data.entity}`,
        );
      }
      throw err;
    }
  }

  async update(
    id: string,
    patch: UpdateCustomFieldData,
  ): Promise<CustomFieldDefinitionEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const setPatch: Record<string, unknown> = {};
    if (patch.label !== undefined) setPatch.label = patch.label;
    if (patch.options !== undefined) setPatch.options = patch.options;
    if (patch.isRequired !== undefined) setPatch.is_required = patch.isRequired;
    if (patch.isRequiredOnResolve !== undefined) {
      setPatch.is_required_on_resolve = patch.isRequiredOnResolve;
    }
    if (patch.position !== undefined) setPatch.position = patch.position;
    if (patch.isActive !== undefined) setPatch.is_active = patch.isActive;

    const doc = await this.model
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), deleted_at: null },
        { $set: setPatch },
        { returnDocument: 'after' },
      )
      .lean<CustomFieldLean>()
      .exec();
    return doc ? toEntity(doc) : null;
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
