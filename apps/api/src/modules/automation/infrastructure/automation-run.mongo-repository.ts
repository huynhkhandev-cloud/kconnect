import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, trusted, Types } from 'mongoose';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import type {
  AutomationRunEntity,
  CreateAutomationRunRecordInput,
} from '../domain/automation-rule.entity';
import type { AutomationRunRepository } from '../domain/automation-rule.repository';
import {
  AutomationRunDocument,
  type HydratedAutomationRunDocument,
} from './schemas/automation-run.schema';

function mapRunDoc(doc: HydratedAutomationRunDocument): AutomationRunEntity {
  return {
    id: doc._id.toHexString(),
    ruleId: doc.rule_id.toHexString(),
    ticketId: doc.ticket_id.toHexString(),
    trigger: doc.trigger,
    eventId: doc.event_id ?? null,
    chainId: doc.chain_id ?? null,
    status: doc.status,
    actionsResult: Array.isArray(doc.actions_result) ? [...doc.actions_result] : [],
    depth: doc.depth ?? 0,
    durationMs: doc.duration_ms ?? 0,
    createdAt: doc.created_at,
  };
}

@Injectable()
export class AutomationRunMongoRepository implements AutomationRunRepository {
  constructor(
    @InjectModel(AutomationRunDocument.name)
    private readonly model: Model<HydratedAutomationRunDocument>,
  ) {}

  async create(input: CreateAutomationRunRecordInput): Promise<AutomationRunEntity> {
    const doc = await this.model.create({
      rule_id: new Types.ObjectId(input.ruleId),
      ticket_id: new Types.ObjectId(input.ticketId),
      trigger: input.trigger,
      event_id: input.eventId,
      chain_id: input.chainId,
      status: input.status,
      actions_result: input.actionsResult,
      depth: input.depth,
      duration_ms: input.durationMs,
    });
    return mapRunDoc(doc);
  }

  async hasDedupeMatch(ruleId: string, ticketId: string, eventId: string): Promise<boolean> {
    if (!isValidObjectId(ruleId) || !isValidObjectId(ticketId) || !eventId) {
      return false;
    }
    const existing = await this.model
      .exists({
        rule_id: new Types.ObjectId(ruleId),
        ticket_id: new Types.ObjectId(ticketId),
        event_id: eventId,
      })
      .exec();
    return Boolean(existing);
  }

  async countRunsForTicket(ticketId: string): Promise<number> {
    if (!isValidObjectId(ticketId)) return 0;
    return this.model
      .countDocuments({
        ticket_id: new Types.ObjectId(ticketId),
        status: trusted({ $ne: 'skipped' }),
      })
      .exec();
  }

  async listByRule(ruleId: string, limit: number): Promise<AutomationRunEntity[]> {
    if (!isValidObjectId(ruleId)) return [];
    const docs = await this.model
      .find({ rule_id: new Types.ObjectId(ruleId) })
      .sort({ created_at: -1, _id: -1 })
      .limit(limit)
      .exec();
    return docs.map(mapRunDoc);
  }

  async listByTicket(ticketId: string, limit: number): Promise<AutomationRunEntity[]> {
    if (!isValidObjectId(ticketId)) return [];
    const docs = await this.model
      .find({ ticket_id: new Types.ObjectId(ticketId) })
      .sort({ created_at: -1, _id: -1 })
      .limit(limit)
      .exec();
    return docs.map(mapRunDoc);
  }
}
