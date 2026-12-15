import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, trusted, Types } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import type { CreateCsatResponseInput, CsatResponseEntity } from '../domain/csat-response.entity';
import type { CsatResponseRepository } from '../domain/csat-response.repository';
import {
  CsatResponseDocument,
  type HydratedCsatResponseDocument,
} from './schemas/csat-response.schema';

function mapCsatDoc(doc: HydratedCsatResponseDocument): CsatResponseEntity {
  return {
    id: doc._id.toHexString(),
    ticketId: doc.ticket_id.toHexString(),
    contactId: doc.contact_id.toHexString(),
    agentId: doc.agent_id ? doc.agent_id.toHexString() : null,
    teamId: doc.team_id ? doc.team_id.toHexString() : null,
    rating: doc.rating,
    comment: doc.comment ?? null,
    submittedAt: doc.submitted_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class CsatResponseMongoRepository implements CsatResponseRepository {
  constructor(
    @InjectModel(CsatResponseDocument.name)
    private readonly model: Model<HydratedCsatResponseDocument>,
  ) {}

  async create(input: CreateCsatResponseInput): Promise<CsatResponseEntity> {
    try {
      const doc = await this.model.create({
        ticket_id: new Types.ObjectId(input.ticketId),
        contact_id: new Types.ObjectId(input.contactId),
        agent_id: input.agentId ? new Types.ObjectId(input.agentId) : null,
        team_id: input.teamId ? new Types.ObjectId(input.teamId) : null,
        rating: input.rating,
        comment: input.comment,
        submitted_at: input.submittedAt,
      });
      return mapCsatDoc(doc);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? (err as { code?: unknown }).code
          : undefined;
      if (code === 11000) {
        throw new AppError(
          'duplicate_resource',
          'Feedback has already been submitted for this ticket',
        );
      }
      throw err;
    }
  }

  async findByTicketId(ticketId: string): Promise<CsatResponseEntity | null> {
    if (!isValidObjectId(ticketId)) return null;
    const doc = await this.model.findOne({ ticket_id: new Types.ObjectId(ticketId) }).exec();
    return doc ? mapCsatDoc(doc) : null;
  }

  async listInRange(filter: {
    from: Date;
    to: Date;
    teamId?: string;
    agentId?: string;
  }): Promise<CsatResponseEntity[]> {
    const query: Record<string, unknown> = {
      submitted_at: trusted({ $gte: filter.from, $lte: filter.to }),
    };
    if (filter.teamId && isValidObjectId(filter.teamId)) {
      query.team_id = new Types.ObjectId(filter.teamId);
    }
    if (filter.agentId && isValidObjectId(filter.agentId)) {
      query.agent_id = new Types.ObjectId(filter.agentId);
    }
    const docs = await this.model.find(query).sort({ submitted_at: -1 }).exec();
    return docs.map(mapCsatDoc);
  }
}
