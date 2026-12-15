import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { AppSettingEntity } from '../domain/app-setting.entity';
import type { AppSettingsRepository } from '../domain/app-setting.repository';
import { AppSetting, type AppSettingDocument } from './app-setting.schema';

type AppSettingLean = AppSetting & { _id: Types.ObjectId };

function toEntity(doc: AppSettingLean): AppSettingEntity {
  return {
    id: doc._id.toHexString(),
    key: doc.key,
    value: doc.value,
    updatedBy: doc.updated_by ? doc.updated_by.toHexString() : null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class AppSettingsMongoRepository implements AppSettingsRepository {
  constructor(
    @InjectModel(AppSetting.name)
    private readonly model: Model<AppSettingDocument>,
  ) {}

  async findAll(): Promise<AppSettingEntity[]> {
    const docs = await this.model.find({}).sort({ key: 1 }).lean<AppSettingLean[]>().exec();
    return docs.map(toEntity);
  }

  async findByKey(key: string): Promise<AppSettingEntity | null> {
    const doc = await this.model.findOne({ key }).lean<AppSettingLean>().exec();
    return doc ? toEntity(doc) : null;
  }

  async upsert(key: string, value: unknown, updatedBy: string | null): Promise<AppSettingEntity> {
    const doc = await this.model
      .findOneAndUpdate(
        { key },
        {
          $set: {
            value,
            updated_by:
              updatedBy && Types.ObjectId.isValid(updatedBy) ? new Types.ObjectId(updatedBy) : null,
          },
        },
        { upsert: true, returnDocument: 'after' },
      )
      .lean<AppSettingLean>()
      .exec();
    return toEntity(doc);
  }
}
