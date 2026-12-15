import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_TYPES,
  type NotificationPreferencesMap,
} from '@kconnect/shared';
import { Model, Types } from 'mongoose';
import type { NotificationPreferenceEntity } from '../domain/notification-preference.entity';
import type { NotificationPreferenceRepository } from '../domain/notification-preference.repository';
import {
  NotificationPreference,
  type NotificationPreferenceDocument,
} from './notification-preference.schema';

function mergeWithDefaults(raw: Record<string, unknown> | undefined): NotificationPreferencesMap {
  const result: NotificationPreferencesMap = {
    ticket_assigned: { ...DEFAULT_NOTIFICATION_PREFERENCES.ticket_assigned },
    mention: { ...DEFAULT_NOTIFICATION_PREFERENCES.mention },
    new_message: { ...DEFAULT_NOTIFICATION_PREFERENCES.new_message },
    sla_at_risk: { ...DEFAULT_NOTIFICATION_PREFERENCES.sla_at_risk },
    sla_breached: { ...DEFAULT_NOTIFICATION_PREFERENCES.sla_breached },
    automation_alert: { ...DEFAULT_NOTIFICATION_PREFERENCES.automation_alert },
  };
  if (!raw) return result;

  for (const type of NOTIFICATION_TYPES) {
    const candidate = raw[type];
    if (typeof candidate === 'object' && candidate !== null) {
      const entry = candidate as Record<string, unknown>;
      result[type] = {
        in_app: typeof entry.in_app === 'boolean' ? entry.in_app : result[type].in_app,
        browser: typeof entry.browser === 'boolean' ? entry.browser : result[type].browser,
        email: typeof entry.email === 'boolean' ? entry.email : result[type].email,
      };
    }
  }
  return result;
}

@Injectable()
export class NotificationPreferenceMongoRepository implements NotificationPreferenceRepository {
  constructor(
    @InjectModel(NotificationPreference.name)
    private readonly model: Model<NotificationPreferenceDocument>,
  ) {}

  private toEntity(doc: NotificationPreferenceDocument): NotificationPreferenceEntity {
    return {
      id: doc._id.toHexString(),
      userId: doc.user_id.toHexString(),
      preferences: mergeWithDefaults(doc.preferences),
      createdAt: doc.created_at,
      updatedAt: doc.updated_at,
    };
  }

  async findByUserId(userId: string): Promise<NotificationPreferenceEntity | null> {
    if (!Types.ObjectId.isValid(userId)) return null;
    const doc = await this.model.findOne({ user_id: new Types.ObjectId(userId) }).exec();
    return doc ? this.toEntity(doc) : null;
  }

  async upsertForUser(
    userId: string,
    preferences: NotificationPreferencesMap,
  ): Promise<NotificationPreferenceEntity> {
    const doc = await this.model
      .findOneAndUpdate(
        { user_id: new Types.ObjectId(userId) },
        { $set: { preferences } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      )
      .exec();
    return this.toEntity(doc);
  }
}
