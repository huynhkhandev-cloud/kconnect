import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import type { CursorNotificationsPage, NotificationEntity } from '../domain/notification.entity';
import type {
  CreateNotificationInput,
  ListNotificationsFilter,
  NotificationRepository,
} from '../domain/notification.repository';
import { Notification, type NotificationDocument } from './notification.schema';

type NotificationLean = Notification & { _id: Types.ObjectId };

function toEntity(doc: NotificationLean): NotificationEntity {
  return {
    id: doc._id.toHexString(),
    userId: doc.user_id.toHexString(),
    type: doc.type,
    ticketId: doc.ticket_id ? doc.ticket_id.toHexString() : null,
    payload: doc.payload ?? {},
    isRead: doc.is_read,
    readAt: doc.read_at ?? null,
    createdAt: doc.created_at,
  };
}

@Injectable()
export class NotificationMongoRepository implements NotificationRepository {
  constructor(
    @InjectModel(Notification.name)
    private readonly model: Model<NotificationDocument>,
  ) {}

  async create(input: CreateNotificationInput): Promise<NotificationEntity> {
    const created = await this.model.create({
      user_id: new Types.ObjectId(input.userId),
      type: input.type,
      ticket_id: input.ticketId ? new Types.ObjectId(input.ticketId) : null,
      payload: input.payload,
      is_read: false,
      read_at: null,
    });
    return toEntity(created.toObject<NotificationLean>());
  }

  async listByUser(filter: ListNotificationsFilter): Promise<CursorNotificationsPage> {
    const query: Record<string, unknown> = {
      user_id: new Types.ObjectId(filter.userId),
    };
    if (filter.isRead !== undefined) {
      query.is_read = filter.isRead;
    }
    if (filter.cursor && Types.ObjectId.isValid(filter.cursor)) {
      query._id = trusted({ $lt: new Types.ObjectId(filter.cursor) });
    }

    const docs = await this.model
      .find(query)
      .sort({ _id: -1 })
      .limit(filter.limit + 1)
      .lean<NotificationLean[]>()
      .exec();

    const hasMore = docs.length > filter.limit;
    const sliced = hasMore ? docs.slice(0, filter.limit) : docs;
    const items = sliced.map(toEntity);
    const last = items[items.length - 1];

    return {
      items,
      hasMore,
      nextCursor: hasMore && last ? last.id : null,
    };
  }

  async markRead(
    userId: string,
    options: { ids?: string[]; all?: boolean },
    now: Date,
  ): Promise<number> {
    const filter: Record<string, unknown> = {
      user_id: new Types.ObjectId(userId),
      is_read: false,
    };

    if (!options.all) {
      const validIds = (options.ids ?? [])
        .filter((id) => Types.ObjectId.isValid(id))
        .map((id) => new Types.ObjectId(id));
      if (validIds.length === 0) {
        return 0;
      }
      filter._id = trusted({ $in: validIds });
    }

    const res = await this.model
      .updateMany(filter, { $set: { is_read: true, read_at: now } })
      .exec();
    return res.modifiedCount;
  }

  async countUnread(userId: string): Promise<number> {
    return this.model
      .countDocuments({
        user_id: new Types.ObjectId(userId),
        is_read: false,
      })
      .exec();
  }
}
