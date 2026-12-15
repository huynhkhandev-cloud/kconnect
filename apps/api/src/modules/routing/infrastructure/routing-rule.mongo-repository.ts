import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { RoutingRuleEntity } from '../domain/routing-rule.entity';
import type {
  CreateRoutingRuleData,
  RoutingRuleRepository,
  UpdateRoutingRuleData,
} from '../domain/routing-rule.repository';
import { RoutingRule, type RoutingRuleDocument } from './routing-rule.schema';

type RoutingRuleLean = RoutingRule & { _id: Types.ObjectId };

function toEntity(doc: RoutingRuleLean): RoutingRuleEntity {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    position: doc.position,
    isActive: doc.is_active,
    conditions: {
      match: doc.conditions.match,
      items: doc.conditions.items.map((item) => ({
        field: item.field,
        operator: item.operator,
        ...(item.value !== undefined ? { value: item.value } : {}),
      })),
    },
    target: {
      teamId: doc.target.team_id ? doc.target.team_id.toHexString() : null,
      assigneeId: doc.target.assignee_id ? doc.target.assignee_id.toHexString() : null,
      priority: doc.target.priority ?? null,
      categoryId: doc.target.category_id ? doc.target.category_id.toHexString() : null,
      requiredSkills: Array.isArray(doc.target.required_skills) ? doc.target.required_skills : [],
    },
    stopOnMatch: doc.stop_on_match,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class RoutingRuleMongoRepository implements RoutingRuleRepository {
  constructor(
    @InjectModel(RoutingRule.name)
    private readonly model: Model<RoutingRuleDocument>,
  ) {}

  async findAll(includeInactive = true): Promise<RoutingRuleEntity[]> {
    const query: Record<string, unknown> = includeInactive ? {} : { is_active: true };
    const docs = await this.model
      .find(query)
      .sort({ position: 1, _id: 1 })
      .lean<RoutingRuleLean[]>()
      .exec();
    return docs.map(toEntity);
  }

  async findById(id: string): Promise<RoutingRuleEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const doc = await this.model.findById(new Types.ObjectId(id)).lean<RoutingRuleLean>().exec();
    return doc ? toEntity(doc) : null;
  }

  async create(data: CreateRoutingRuleData): Promise<RoutingRuleEntity> {
    const created = await this.model.create({
      name: data.name,
      position: data.position,
      is_active: data.isActive,
      conditions: data.conditions,
      target: {
        team_id: data.target.teamId ? new Types.ObjectId(data.target.teamId) : null,
        assignee_id: data.target.assigneeId ? new Types.ObjectId(data.target.assigneeId) : null,
        priority: data.target.priority ?? null,
        category_id: data.target.categoryId ? new Types.ObjectId(data.target.categoryId) : null,
        required_skills: data.target.requiredSkills ?? [],
      },
      stop_on_match: data.stopOnMatch,
    });
    return toEntity(created.toObject<RoutingRuleLean>());
  }

  async update(id: string, patch: UpdateRoutingRuleData): Promise<RoutingRuleEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const $set: Record<string, unknown> = {};
    if (patch.name !== undefined) $set.name = patch.name;
    if (patch.position !== undefined) $set.position = patch.position;
    if (patch.isActive !== undefined) $set.is_active = patch.isActive;
    if (patch.conditions !== undefined) $set.conditions = patch.conditions;
    if (patch.stopOnMatch !== undefined) $set.stop_on_match = patch.stopOnMatch;
    if (patch.target !== undefined) {
      if (patch.target.teamId !== undefined) {
        $set['target.team_id'] = patch.target.teamId
          ? new Types.ObjectId(patch.target.teamId)
          : null;
      }
      if (patch.target.assigneeId !== undefined) {
        $set['target.assignee_id'] = patch.target.assigneeId
          ? new Types.ObjectId(patch.target.assigneeId)
          : null;
      }
      if (patch.target.priority !== undefined) {
        $set['target.priority'] = patch.target.priority;
      }
      if (patch.target.categoryId !== undefined) {
        $set['target.category_id'] = patch.target.categoryId
          ? new Types.ObjectId(patch.target.categoryId)
          : null;
      }
      if (patch.target.requiredSkills !== undefined) {
        $set['target.required_skills'] = patch.target.requiredSkills;
      }
    }

    const doc = await this.model
      .findByIdAndUpdate(new Types.ObjectId(id), { $set }, { returnDocument: 'after' })
      .lean<RoutingRuleLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async reorder(items: Array<{ id: string; position: number }>): Promise<void> {
    if (items.length === 0) return;
    await this.model.bulkWrite(
      items
        .filter((item) => Types.ObjectId.isValid(item.id))
        .map((item) => ({
          updateOne: {
            filter: { _id: new Types.ObjectId(item.id) },
            update: { $set: { position: item.position } },
          },
        })),
    );
  }

  async delete(id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) {
      return false;
    }
    const res = await this.model.deleteOne({ _id: new Types.ObjectId(id) }).exec();
    return res.deletedCount > 0;
  }
}
