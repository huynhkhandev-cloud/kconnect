import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { TicketSuggestionStatus } from '@kconnect/shared';
import { Model, Types } from 'mongoose';
import type { TicketSuggestionEntity } from '../domain/ticket-suggestion.entity';
import type {
  TicketSuggestionRepository,
  UpsertTicketSuggestionInput,
} from '../domain/ticket-suggestion.repository';
import {
  TicketSuggestionDocument,
  type HydratedTicketSuggestionDocument,
} from './schemas/ticket-suggestion.schema';

@Injectable()
export class TicketSuggestionMongoRepository implements TicketSuggestionRepository {
  constructor(
    @InjectModel(TicketSuggestionDocument.name)
    private readonly model: Model<HydratedTicketSuggestionDocument>,
  ) {}

  private toEntity(doc: HydratedTicketSuggestionDocument): TicketSuggestionEntity {
    return {
      id: doc._id.toHexString(),
      ticketId: doc.ticket_id.toHexString(),
      provider: doc.provider,
      status: doc.status,
      suggestedCategoryId: doc.suggested_category_id
        ? doc.suggested_category_id.toHexString()
        : null,
      suggestedCategoryName: doc.suggested_category_name ?? null,
      suggestedPriority: doc.suggested_priority ?? null,
      sentiment: doc.sentiment,
      language: doc.language,
      confidence: doc.confidence,
      rationale: doc.rationale ?? '',
      autoApplied: Boolean(doc.auto_applied),
      createdAt: doc.created_at,
      updatedAt: doc.updated_at,
    };
  }

  async findByTicketId(ticketId: string): Promise<TicketSuggestionEntity | null> {
    if (!Types.ObjectId.isValid(ticketId)) return null;
    const doc = await this.model.findOne({ ticket_id: new Types.ObjectId(ticketId) }).exec();
    return doc ? this.toEntity(doc) : null;
  }

  async upsertByTicketId(input: UpsertTicketSuggestionInput): Promise<TicketSuggestionEntity> {
    const doc = await this.model
      .findOneAndUpdate(
        { ticket_id: new Types.ObjectId(input.ticketId) },
        {
          $set: {
            provider: input.provider,
            status: input.status,
            suggested_category_id: input.suggestedCategoryId
              ? new Types.ObjectId(input.suggestedCategoryId)
              : null,
            suggested_category_name: input.suggestedCategoryName,
            suggested_priority: input.suggestedPriority,
            sentiment: input.sentiment,
            language: input.language,
            confidence: input.confidence,
            rationale: input.rationale,
            auto_applied: input.autoApplied,
          },
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      )
      .exec();
    return this.toEntity(doc);
  }

  async updateStatus(
    ticketId: string,
    status: TicketSuggestionStatus,
  ): Promise<TicketSuggestionEntity | null> {
    if (!Types.ObjectId.isValid(ticketId)) return null;
    const doc = await this.model
      .findOneAndUpdate(
        { ticket_id: new Types.ObjectId(ticketId) },
        { $set: { status } },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? this.toEntity(doc) : null;
  }
}
