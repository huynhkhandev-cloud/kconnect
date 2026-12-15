import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { AutomationTrigger } from '@kconnect/shared';
import { Model, Types } from 'mongoose';
import { applySoftDeleteFilter } from '../../../infrastructure/database/base-repository.util';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import type {
  AutomationRuleEntity,
  CreateAutomationRuleRecordInput,
  UpdateAutomationRuleRecordInput,
} from '../domain/automation-rule.entity';
import type { AutomationRuleRepository } from '../domain/automation-rule.repository';
import {
  AutomationRuleDocument,
  type HydratedAutomationRuleDocument,
} from './schemas/automation-rule.schema';

function mapRuleDoc(doc: HydratedAutomationRuleDocument): AutomationRuleEntity {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    description: doc.description ?? '',
    trigger: doc.trigger,
    conditions: doc.conditions ?? { match: 'all', items: [] },
    actions: Array.isArray(doc.actions)
      ? doc.actions.map((a) => ({
          type: a.type,
          params: a.params && typeof a.params === 'object' ? { ...a.params } : {},
          on_error: a.on_error ?? 'continue',
        }))
      : [],
    position: doc.position ?? 100,
    isActive: Boolean(doc.is_active),
    idleMinutes: doc.idle_minutes ?? null,
    runCount: doc.run_count ?? 0,
    lastRunAt: doc.last_run_at ?? null,
    deletedAt: doc.deleted_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class AutomationRuleMongoRepository implements AutomationRuleRepository {
  constructor(
    @InjectModel(AutomationRuleDocument.name)
    private readonly model: Model<HydratedAutomationRuleDocument>,
  ) {}

  async create(input: CreateAutomationRuleRecordInput): Promise<AutomationRuleEntity> {
    const doc = await this.model.create({
      name: input.name,
      description: input.description,
      trigger: input.trigger,
      conditions: input.conditions,
      actions: input.actions,
      position: input.position,
      is_active: input.isActive,
      idle_minutes: input.idleMinutes,
    });
    return mapRuleDoc(doc);
  }

  async findById(id: string): Promise<AutomationRuleEntity | null> {
    if (!isValidObjectId(id)) return null;
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      _id: new Types.ObjectId(id),
    });
    const doc = await this.model.findOne(filter).exec();
    return doc ? mapRuleDoc(doc) : null;
  }

  async findAll(options?: {
    trigger?: AutomationTrigger;
    activeOnly?: boolean;
  }): Promise<AutomationRuleEntity[]> {
    const filter: Record<string, unknown> = applySoftDeleteFilter({});
    if (options?.trigger) filter.trigger = options.trigger;
    if (options?.activeOnly) filter.is_active = true;
    const docs = await this.model.find(filter).sort({ position: 1, created_at: 1 }).exec();
    return docs.map(mapRuleDoc);
  }

  async update(
    id: string,
    patch: UpdateAutomationRuleRecordInput,
  ): Promise<AutomationRuleEntity | null> {
    if (!isValidObjectId(id)) return null;
    const $set: Record<string, unknown> = {};
    if (patch.name !== undefined) $set.name = patch.name;
    if (patch.description !== undefined) $set.description = patch.description;
    if (patch.trigger !== undefined) $set.trigger = patch.trigger;
    if (patch.conditions !== undefined) $set.conditions = patch.conditions;
    if (patch.actions !== undefined) $set.actions = patch.actions;
    if (patch.position !== undefined) $set.position = patch.position;
    if (patch.isActive !== undefined) $set.is_active = patch.isActive;
    if (patch.idleMinutes !== undefined) $set.idle_minutes = patch.idleMinutes;

    const filter: Record<string, unknown> = applySoftDeleteFilter({
      _id: new Types.ObjectId(id),
    });
    const doc = await this.model
      .findOneAndUpdate(filter, { $set }, { returnDocument: 'after' })
      .exec();
    return doc ? mapRuleDoc(doc) : null;
  }

  async recordExecutionStats(id: string, ranAt: Date): Promise<void> {
    if (!isValidObjectId(id)) return;
    await this.model
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }), {
        $inc: { run_count: 1 },
        $set: { last_run_at: ranAt },
      })
      .exec();
  }

  async softDelete(id: string, deletedAt: Date): Promise<boolean> {
    if (!isValidObjectId(id)) return false;
    const res = await this.model
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }), {
        $set: { deleted_at: deletedAt, is_active: false },
      })
      .exec();
    return res.modifiedCount > 0;
  }
}
