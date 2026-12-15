import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import type { BusinessHoursEntity } from '../domain/business-hours.entity';
import type {
  BusinessHoursRepository,
  CreateBusinessHoursInput,
  UpdateBusinessHoursInput,
} from '../domain/business-hours.repository';
import { BusinessHours, type BusinessHoursDocument } from './business-hours.schema';

type BusinessHoursLean = BusinessHours & { _id: Types.ObjectId };

function toEntity(doc: BusinessHoursLean): BusinessHoursEntity {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    timeZone: doc.time_zone,
    weeklySchedule: doc.weekly_schedule.map((d) => ({
      day: d.day,
      intervals: d.intervals.map((i) => ({ start: i.start, end: i.end })),
    })),
    holidays: doc.holidays.map((h) => ({ date: h.date, name: h.name })),
    isDefault: doc.is_default,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class BusinessHoursMongoRepository implements BusinessHoursRepository {
  constructor(
    @InjectModel(BusinessHours.name)
    private readonly model: Model<BusinessHoursDocument>,
  ) {}

  async create(input: CreateBusinessHoursInput): Promise<BusinessHoursEntity> {
    try {
      const created = await this.model.create({
        name: input.name,
        time_zone: input.timeZone,
        weekly_schedule: input.weeklySchedule,
        holidays: input.holidays,
        is_default: input.isDefault,
      });
      return toEntity(created.toObject<BusinessHoursLean>());
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new AppError(
          'duplicate_resource',
          `Business hours schedule "${input.name}" already exists`,
        );
      }
      throw err;
    }
  }

  async findById(id: string): Promise<BusinessHoursEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const doc = await this.model.findById(new Types.ObjectId(id)).lean<BusinessHoursLean>().exec();
    return doc ? toEntity(doc) : null;
  }

  async findDefault(): Promise<BusinessHoursEntity | null> {
    const doc = await this.model
      .findOne({ is_default: true })
      .sort({ created_at: 1 })
      .lean<BusinessHoursLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async listAll(): Promise<BusinessHoursEntity[]> {
    const docs = await this.model
      .find({})
      .sort({ is_default: -1, name: 1 })
      .lean<BusinessHoursLean[]>()
      .exec();
    return docs.map(toEntity);
  }

  async update(id: string, patch: UpdateBusinessHoursInput): Promise<BusinessHoursEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const setPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) setPatch.name = patch.name;
    if (patch.timeZone !== undefined) setPatch.time_zone = patch.timeZone;
    if (patch.weeklySchedule !== undefined) setPatch.weekly_schedule = patch.weeklySchedule;
    if (patch.holidays !== undefined) setPatch.holidays = patch.holidays;
    if (patch.isDefault !== undefined) setPatch.is_default = patch.isDefault;

    try {
      const doc = await this.model
        .findByIdAndUpdate(new Types.ObjectId(id), { $set: setPatch }, { returnDocument: 'after' })
        .lean<BusinessHoursLean>()
        .exec();
      return doc ? toEntity(doc) : null;
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        throw new AppError(
          'duplicate_resource',
          `Business hours schedule "${patch.name ?? ''}" already exists`,
        );
      }
      throw err;
    }
  }

  async clearDefaultExcept(id: string): Promise<void> {
    if (!Types.ObjectId.isValid(id)) {
      return;
    }
    await this.model
      .updateMany(
        { _id: trusted({ $ne: new Types.ObjectId(id) }), is_default: true },
        { $set: { is_default: false } },
      )
      .exec();
  }

  async delete(id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) {
      return false;
    }
    const res = await this.model.deleteOne({ _id: new Types.ObjectId(id) }).exec();
    return res.deletedCount > 0;
  }
}
