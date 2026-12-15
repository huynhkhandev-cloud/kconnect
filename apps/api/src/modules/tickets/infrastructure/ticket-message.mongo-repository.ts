import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { MessageSenderType } from '@kconnect/shared';
import { Model, trusted, Types } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import { applySoftDeleteFilter } from '../../../infrastructure/database/base-repository.util';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import type {
  CreateTicketMessageInput,
  CursorMessagesPage,
  ListTicketMessagesFilter,
  TicketMessageEntity,
} from '../domain/ticket-message.entity';
import type {
  CreateMessageIdempotentResult,
  TicketMessageRepository,
} from '../domain/ticket-message.repository';
import {
  HydratedTicketMessageDocument,
  TicketMessageDocument,
} from './schemas/ticket-message.schema';

interface MessageCursorPayload {
  createdAt: string;
  id: string;
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

function encodeMessageCursor(payload: MessageCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeMessageCursor(raw: string): MessageCursorPayload {
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    ) as Partial<MessageCursorPayload>;
    if (
      typeof parsed.createdAt !== 'string' ||
      typeof parsed.id !== 'string' ||
      !isValidObjectId(parsed.id) ||
      Number.isNaN(Date.parse(parsed.createdAt))
    ) {
      throw new Error('Invalid cursor');
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    throw new AppError('validation_failed', 'Invalid message pagination cursor');
  }
}

export function mapTicketMessageDocToEntity(
  doc: HydratedTicketMessageDocument,
): TicketMessageEntity {
  return {
    id: doc._id.toHexString(),
    ticketId: doc.ticket_id.toHexString(),
    senderType: doc.sender_type,
    senderId: doc.sender_id ? doc.sender_id.toHexString() : null,
    type: doc.type,
    content: doc.content,
    contentHtml: doc.content_html ?? null,
    isInternal: Boolean(doc.is_internal),
    mentionUserIds: Array.isArray(doc.mention_user_ids)
      ? doc.mention_user_ids.map((id) => id.toHexString())
      : [],
    attachmentIds: Array.isArray(doc.attachment_ids)
      ? doc.attachment_ids.map((id) => id.toHexString())
      : [],
    clientMessageId: doc.client_message_id ?? null,
    deliveryStatus: doc.delivery_status,
    deliveredAt: doc.delivered_at ?? null,
    readAt: doc.read_at ?? null,
    externalId: doc.external_id ?? null,
    metadata: doc.metadata && typeof doc.metadata === 'object' ? { ...doc.metadata } : {},
    editedAt: doc.edited_at ?? null,
    deletedAt: doc.deleted_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version ?? 0,
  };
}

@Injectable()
export class TicketMessageMongoRepository implements TicketMessageRepository {
  constructor(
    @InjectModel(TicketMessageDocument.name)
    private readonly messageModel: Model<HydratedTicketMessageDocument>,
  ) {}

  async findById(id: string): Promise<TicketMessageEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const doc = await this.messageModel
      .findOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }))
      .exec();
    return doc ? mapTicketMessageDocToEntity(doc) : null;
  }

  async findByTicketAndClientMessageId(
    ticketId: string,
    clientMessageId: string,
  ): Promise<TicketMessageEntity | null> {
    if (!isValidObjectId(ticketId) || !clientMessageId.trim()) {
      return null;
    }
    const doc = await this.messageModel
      .findOne(
        applySoftDeleteFilter({
          ticket_id: new Types.ObjectId(ticketId),
          client_message_id: clientMessageId.trim(),
        }),
      )
      .exec();
    return doc ? mapTicketMessageDocToEntity(doc) : null;
  }

  async createIdempotent(input: CreateTicketMessageInput): Promise<CreateMessageIdempotentResult> {
    if (input.clientMessageId) {
      const existing = await this.findByTicketAndClientMessageId(
        input.ticketId,
        input.clientMessageId,
      );
      if (existing) {
        return { message: existing, isDuplicate: true };
      }
    }

    try {
      const doc = await this.messageModel.create({
        ticket_id: new Types.ObjectId(input.ticketId),
        sender_type: input.senderType,
        sender_id: input.senderId ? new Types.ObjectId(input.senderId) : null,
        type: input.type,
        content: input.content,
        content_html: input.contentHtml ?? null,
        is_internal: input.isInternal,
        mention_user_ids: input.mentionUserIds
          .filter(isValidObjectId)
          .map((id) => new Types.ObjectId(id)),
        attachment_ids: input.attachmentIds
          .filter(isValidObjectId)
          .map((id) => new Types.ObjectId(id)),
        client_message_id: input.clientMessageId,
        external_id: input.externalId ?? null,
        delivery_status: 'sent',
        metadata: input.metadata ? { ...input.metadata } : {},
      });
      return { message: mapTicketMessageDocToEntity(doc), isDuplicate: false };
    } catch (err) {
      if (isDuplicateKeyError(err) && input.clientMessageId) {
        const raced = await this.findByTicketAndClientMessageId(
          input.ticketId,
          input.clientMessageId,
        );
        if (raced) {
          return { message: raced, isDuplicate: true };
        }
      }
      throw err;
    }
  }

  async listByTicket(
    ticketId: string,
    filter: ListTicketMessagesFilter,
  ): Promise<CursorMessagesPage> {
    if (!isValidObjectId(ticketId)) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    const andClauses: Record<string, unknown>[] = [
      applySoftDeleteFilter({ ticket_id: new Types.ObjectId(ticketId) }),
    ];

    if (!filter.includeInternal) {
      andClauses.push({ is_internal: false });
    }

    if (filter.afterId && isValidObjectId(filter.afterId)) {
      const anchor = await this.messageModel
        .findOne(
          applySoftDeleteFilter({
            _id: new Types.ObjectId(filter.afterId),
            ticket_id: new Types.ObjectId(ticketId),
          }),
        )
        .exec();
      if (anchor) {
        andClauses.push({
          $or: trusted([
            { created_at: trusted({ $gt: anchor.created_at }) },
            { created_at: anchor.created_at, _id: trusted({ $gt: anchor._id }) },
          ]),
        });
      } else {
        andClauses.push({ _id: trusted({ $gt: new Types.ObjectId(filter.afterId) }) });
      }
    } else if (filter.cursor) {
      const decoded = decodeMessageCursor(filter.cursor);
      const cursorDate = new Date(decoded.createdAt);
      const cursorOid = new Types.ObjectId(decoded.id);
      andClauses.push({
        $or: trusted([
          { created_at: trusted({ $gt: cursorDate }) },
          { created_at: cursorDate, _id: trusted({ $gt: cursorOid }) },
        ]),
      });
    }

    const query = andClauses.length === 1 ? andClauses[0]! : { $and: trusted(andClauses) };

    const docs = await this.messageModel
      .find(query)
      .sort({ created_at: 1, _id: 1 })
      .limit(filter.limit + 1)
      .exec();

    const hasMore = docs.length > filter.limit;
    const pageDocs = hasMore ? docs.slice(0, filter.limit) : docs;
    const items = pageDocs.map(mapTicketMessageDocToEntity);
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeMessageCursor({
            createdAt: last.createdAt.toISOString(),
            id: last.id,
          })
        : null;

    return { items, nextCursor, hasMore };
  }

  async markDelivered(
    ticketId: string,
    messageIds: string[],
    deliveredAt: Date,
  ): Promise<string[]> {
    if (!isValidObjectId(ticketId) || messageIds.length === 0) {
      return [];
    }
    const validIds = messageIds.filter(isValidObjectId).map((id) => new Types.ObjectId(id));
    if (validIds.length === 0) {
      return [];
    }

    const candidates = await this.messageModel
      .find(
        applySoftDeleteFilter({
          ticket_id: new Types.ObjectId(ticketId),
          _id: trusted({ $in: validIds }),
          delivery_status: 'sent' as const,
        }),
      )
      .select({ _id: 1 })
      .exec();

    if (candidates.length === 0) {
      return [];
    }
    const idsToUpdate: Types.ObjectId[] = candidates.map((d) => d._id);
    await this.messageModel
      .updateMany(
        { _id: trusted({ $in: idsToUpdate }), delivery_status: 'sent' },
        { $set: { delivery_status: 'delivered', delivered_at: deliveredAt } },
      )
      .exec();

    return idsToUpdate.map((id) => id.toHexString());
  }

  async markReadUpTo(
    ticketId: string,
    upToMessageId: string,
    targetSenderTypes: readonly MessageSenderType[],
    readAt: Date,
  ): Promise<string[]> {
    if (!isValidObjectId(ticketId) || !isValidObjectId(upToMessageId)) {
      return [];
    }

    const ticketOid = new Types.ObjectId(ticketId);
    const targetOid = new Types.ObjectId(upToMessageId);
    const boundary = await this.messageModel
      .findOne(applySoftDeleteFilter({ _id: targetOid, ticket_id: ticketOid }))
      .exec();

    if (!boundary) {
      throw new AppError('not_found', 'Message not found on this ticket');
    }

    const filter: Record<string, unknown> = {
      $and: trusted([
        applySoftDeleteFilter({
          ticket_id: ticketOid,
          is_internal: false,
          sender_type: trusted({ $in: [...targetSenderTypes] }),
          delivery_status: trusted({ $in: ['sent', 'delivered'] }),
        }),
        {
          $or: trusted([
            { created_at: trusted({ $lt: boundary.created_at }) },
            { created_at: boundary.created_at, _id: trusted({ $lte: boundary._id }) },
          ]),
        },
      ]),
    };

    const unreadDocs = await this.messageModel
      .find(filter)
      .select({ _id: 1, delivered_at: 1 })
      .exec();

    if (unreadDocs.length === 0) {
      return [];
    }

    const ids = unreadDocs.map((d) => d._id);
    await this.messageModel
      .updateMany(
        { _id: trusted({ $in: ids }) },
        {
          $set: {
            delivery_status: 'read',
            read_at: readAt,
          },
        },
      )
      .exec();

    // Ensure delivered_at is also set for messages transitioning directly sent -> read
    await this.messageModel
      .updateMany(
        { _id: trusted({ $in: ids }), delivered_at: null },
        { $set: { delivered_at: readAt } },
      )
      .exec();

    return ids.map((id) => id.toHexString());
  }

  async reassignMessagesToTicket(sourceTicketId: string, targetTicketId: string): Promise<number> {
    if (!isValidObjectId(sourceTicketId) || !isValidObjectId(targetTicketId)) {
      return 0;
    }
    const res = await this.messageModel
      .updateMany(applySoftDeleteFilter({ ticket_id: new Types.ObjectId(sourceTicketId) }), {
        $set: { ticket_id: new Types.ObjectId(targetTicketId) },
      })
      .exec();
    return res.modifiedCount;
  }

  async findByExternalId(externalId: string): Promise<TicketMessageEntity | null> {
    const trimmed = externalId.trim();
    if (!trimmed) return null;
    const doc = await this.messageModel
      .findOne(applySoftDeleteFilter({ external_id: trimmed }))
      .exec();
    return doc ? mapTicketMessageDocToEntity(doc) : null;
  }

  async findExternalIdsForTicket(ticketId: string, limit = 20): Promise<string[]> {
    if (!isValidObjectId(ticketId)) return [];
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      ticket_id: new Types.ObjectId(ticketId),
      external_id: trusted({ $ne: null }),
    });
    const docs = await this.messageModel
      .find(filter)
      .sort({ created_at: 1, _id: 1 })
      .limit(limit)
      .select({ external_id: 1 })
      .exec();
    return docs
      .map((d) => d.external_id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
  }

  async setExternalId(messageId: string, externalId: string): Promise<void> {
    if (!isValidObjectId(messageId) || !externalId.trim()) return;
    await this.messageModel
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(messageId) }), {
        $set: { external_id: externalId.trim() },
      })
      .exec();
  }
}
