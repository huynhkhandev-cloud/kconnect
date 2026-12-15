import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import type { SlaPolicyEntity } from '../domain/sla-policy.entity';
import type {
  CreateSlaPolicyData,
  SlaPolicyRepository,
  UpdateSlaPolicyData,
} from '../domain/sla-policy.repository';
import { SlaPolicy, type SlaPolicyDocument } from './sla-policy.schema';

type SlaPolicyLean = SlaPolicy & { _id: Types.ObjectId };

function toEntity(doc: SlaPolicyLean): SlaPolicyEntity {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    isDefault: doc.is_default,
    isActive: doc.is_active,
    conditions: doc.conditions
      ? {
          match: doc.conditions.match,
          items: doc.conditions.items.map((item) => ({
            field: item.field,
            operator: item.operator,
            ...(item.value !== undefined ? { value: item.value } : {}),
          })),
        }
      : null,
    targets: doc.targets,
    businessHoursOnly: doc.business_hours_only,
    businessHoursId: doc.business_hours_id ? doc.business_hours_id.toHexString() : null,
    atRiskThresholdPercent: doc.at_risk_threshold_percent,
    pauseOnStatuses: [...doc.pause_on_statuses],
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class SlaPolicyMongoRepository implements SlaPolicyRepository {
  constructor(
    @InjectModel(SlaPolicy.name)
    private readonly model: Model<SlaPolicyDocument>,
  ) {}

  async findAll(includeInactive = true): Promise<SlaPolicyEntity[]> {
    const query: Record<string, unknown> = includeInactive ? {} : { is_active: true };
    const docs = await this.model
      .find(query)
      .sort({ is_default: 1, created_at: 1 })
      .lean<SlaPolicyLean[]>()
      .exec();
    return docs.map(toEntity);
  }

  async findById(id: string): Promise<SlaPolicyEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.model.findById(new Types.ObjectId(id)).lean<SlaPolicyLean>().exec();
    return doc ? toEntity(doc) : null;
  }

  async findDefault(): Promise<SlaPolicyEntity | null> {
    const doc = await this.model
      .findOne({ is_active: true, is_default: true })
      .lean<SlaPolicyLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async create(data: CreateSlaPolicyData): Promise<SlaPolicyEntity> {
    const created = await this.model.create({
      name: data.name,
      is_default: data.isDefault,
      is_active: data.isActive,
      conditions: data.conditions,
      targets: data.targets,
      business_hours_only: data.businessHoursOnly,
      business_hours_id: data.businessHoursId ? new Types.ObjectId(data.businessHoursId) : null,
      at_risk_threshold_percent: data.atRiskThresholdPercent,
      pause_on_statuses: data.pauseOnStatuses,
    });
    return toEntity(created.toObject<SlaPolicyLean>());
  }

  async update(id: string, patch: UpdateSlaPolicyData): Promise<SlaPolicyEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const $set: Record<string, unknown> = {};
    if (patch.name !== undefined) $set.name = patch.name;
    if (patch.isDefault !== undefined) $set.is_default = patch.isDefault;
    if (patch.isActive !== undefined) $set.is_active = patch.isActive;
    if (patch.conditions !== undefined) $set.conditions = patch.conditions;
    if (patch.targets !== undefined) $set.targets = patch.targets;
    if (patch.businessHoursOnly !== undefined) $set.business_hours_only = patch.businessHoursOnly;
    if (patch.businessHoursId !== undefined) {
      $set.business_hours_id = patch.businessHoursId
        ? new Types.ObjectId(patch.businessHoursId)
        : null;
    }
    if (patch.atRiskThresholdPercent !== undefined) {
      $set.at_risk_threshold_percent = patch.atRiskThresholdPercent;
    }
    if (patch.pauseOnStatuses !== undefined) $set.pause_on_statuses = patch.pauseOnStatuses;

    const doc = await this.model
      .findByIdAndUpdate(new Types.ObjectId(id), { $set }, { returnDocument: 'after' })
      .lean<SlaPolicyLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async clearDefaultExcept(id: string): Promise<void> {
    if (!Types.ObjectId.isValid(id)) return;
    await this.model
      .updateMany(
        { _id: trusted({ $ne: new Types.ObjectId(id) }), is_default: true },
        { $set: { is_default: false } },
      )
      .exec();
  }

  async delete(id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    const res = await this.model.deleteOne({ _id: new Types.ObjectId(id) }).exec();
    return res.deletedCount > 0;
  }
}
