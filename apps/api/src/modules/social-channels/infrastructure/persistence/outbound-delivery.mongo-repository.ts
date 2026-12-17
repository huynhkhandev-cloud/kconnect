import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { OutboundDeliveryStatus } from '@kconnect/shared';
import type { OutboundDeliveryEntity } from '../../domain/social-channel.entity';
import type {
  CreateOutboundDeliveryInput,
  OutboundDeliveryRepository,
} from '../../domain/social-channel.repository';
import {
  OutboundDeliverySchemaModel,
  type OutboundDeliveryDocument,
} from '../schemas/outbound-delivery.schema';

function toEntity(doc: OutboundDeliveryDocument): OutboundDeliveryEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    channelAccountId: doc.channel_account_id.toString(),
    ticketId: doc.ticket_id ? doc.ticket_id.toString() : null,
    messageId: doc.message_id,
    externalMessageId: doc.external_message_id,
    kind: doc.kind,
    status: doc.status,
    messagingTag: doc.messaging_tag,
    error: doc.error,
    attempts: doc.attempts,
    costVnd: doc.cost_vnd,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class OutboundDeliveryMongoRepository implements OutboundDeliveryRepository {
  constructor(
    @InjectModel(OutboundDeliverySchemaModel.name)
    private readonly model: Model<OutboundDeliveryDocument>,
  ) {}

  async create(input: CreateOutboundDeliveryInput): Promise<OutboundDeliveryEntity> {
    const created = await this.model.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      channel_account_id: new Types.ObjectId(input.channelAccountId),
      ticket_id: input.ticketId ? new Types.ObjectId(input.ticketId) : null,
      message_id: input.messageId,
      external_message_id: input.externalMessageId ?? null,
      kind: input.kind,
      status: input.status,
      messaging_tag: input.messagingTag ?? null,
      error: input.error ?? null,
      attempts: input.attempts ?? 1,
      cost_vnd: input.costVnd ?? 0,
    });
    return toEntity(created);
  }

  async findById(workspaceId: string, id: string): Promise<OutboundDeliveryEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.model
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async listByWorkspace(
    workspaceId: string,
    filter?: {
      status?: OutboundDeliveryStatus;
      channelAccountId?: string;
      limit?: number;
    },
  ): Promise<OutboundDeliveryEntity[]> {
    const query: Record<string, unknown> = { workspace_id: new Types.ObjectId(workspaceId) };
    if (filter?.status) query.status = filter.status;
    if (filter?.channelAccountId && Types.ObjectId.isValid(filter.channelAccountId)) {
      query.channel_account_id = new Types.ObjectId(filter.channelAccountId);
    }
    const docs = await this.model
      .find(query)
      .sort({ created_at: -1 })
      .limit(filter?.limit ?? 50)
      .exec();
    return docs.map(toEntity);
  }

  async updateStatus(
    workspaceId: string,
    id: string,
    patch: {
      status: OutboundDeliveryStatus;
      externalMessageId?: string | null;
      error?: string | null;
      attempts?: number;
    },
  ): Promise<OutboundDeliveryEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const set: Record<string, unknown> = { status: patch.status };
    if (patch.externalMessageId !== undefined) set.external_message_id = patch.externalMessageId;
    if (patch.error !== undefined) set.error = patch.error;
    if (patch.attempts !== undefined) set.attempts = patch.attempts;

    const updated = await this.model
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) },
        { $set: set },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? toEntity(updated) : null;
  }
}
