import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import {
  TENANT_LOOKUP_PORT,
  type TenantLookupPort,
} from '../../../common/tenancy/tenant-lookup.port';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_TYPES,
  type ListNotificationsQuery,
  type MarkNotificationsReadRequest,
  type NotificationChannel,
  type NotificationPreferencesMap,
  type NotificationPreferencesResponse,
  type NotificationType,
  type UpdateNotificationPreferencesRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import type { CursorNotificationsPage, NotificationEntity } from '../domain/notification.entity';
import {
  NOTIFICATION_PREFERENCE_REPOSITORY,
  type NotificationPreferenceRepository,
} from '../domain/notification-preference.repository';
import {
  NOTIFICATION_REPOSITORY,
  type NotificationRepository,
} from '../domain/notification.repository';

function cloneDefaultPreferences(): NotificationPreferencesMap {
  return {
    ticket_assigned: { ...DEFAULT_NOTIFICATION_PREFERENCES.ticket_assigned },
    mention: { ...DEFAULT_NOTIFICATION_PREFERENCES.mention },
    new_message: { ...DEFAULT_NOTIFICATION_PREFERENCES.new_message },
    sla_at_risk: { ...DEFAULT_NOTIFICATION_PREFERENCES.sla_at_risk },
    sla_breached: { ...DEFAULT_NOTIFICATION_PREFERENCES.sla_breached },
    automation_alert: { ...DEFAULT_NOTIFICATION_PREFERENCES.automation_alert },
  };
}

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(NOTIFICATION_REPOSITORY)
    private readonly repo: NotificationRepository,
    private readonly events: EventEmitter2,
    @Inject(TENANT_LOOKUP_PORT) private readonly tenants: TenantLookupPort,
    @Optional()
    @Inject(NOTIFICATION_PREFERENCE_REPOSITORY)
    private readonly prefRepo?: NotificationPreferenceRepository,
  ) {}

  async isChannelEnabled(
    userId: string,
    type: NotificationType,
    channel: NotificationChannel,
  ): Promise<boolean> {
    const workspaceId = TenantContext.get()?.workspaceId;
    if (workspaceId) {
      const member = await this.tenants.findActiveMembership(workspaceId, userId);
      if (member?.status !== 'active' || member.workspaceStatus === 'deleted') return false;
    }
    if (!this.prefRepo) {
      return DEFAULT_NOTIFICATION_PREFERENCES[type][channel];
    }
    const stored = await this.prefRepo.findByUserId(userId);
    if (!stored) {
      return DEFAULT_NOTIFICATION_PREFERENCES[type][channel];
    }
    return stored.preferences[type][channel];
  }

  async getPreferencesForUser(actor: AuthenticatedUser): Promise<NotificationPreferencesResponse> {
    const stored = this.prefRepo ? await this.prefRepo.findByUserId(actor.id) : null;
    return {
      user_id: actor.id,
      preferences: stored ? stored.preferences : cloneDefaultPreferences(),
      updated_at: stored ? stored.updatedAt.toISOString() : null,
    };
  }

  async updatePreferencesForUser(
    actor: AuthenticatedUser,
    input: UpdateNotificationPreferencesRequest,
  ): Promise<NotificationPreferencesResponse> {
    const existing = this.prefRepo ? await this.prefRepo.findByUserId(actor.id) : null;
    const merged: NotificationPreferencesMap = existing
      ? {
          ticket_assigned: { ...existing.preferences.ticket_assigned },
          mention: { ...existing.preferences.mention },
          new_message: { ...existing.preferences.new_message },
          sla_at_risk: { ...existing.preferences.sla_at_risk },
          sla_breached: { ...existing.preferences.sla_breached },
          automation_alert: { ...existing.preferences.automation_alert },
        }
      : cloneDefaultPreferences();

    for (const type of NOTIFICATION_TYPES) {
      const patch = input.preferences[type];
      if (!patch) continue;
      merged[type] = {
        in_app: patch.in_app ?? merged[type].in_app,
        browser: patch.browser ?? merged[type].browser,
        email: patch.email ?? merged[type].email,
      };
    }

    if (!this.prefRepo) {
      return {
        user_id: actor.id,
        preferences: merged,
        updated_at: new Date().toISOString(),
      };
    }

    const saved = await this.prefRepo.upsertForUser(actor.id, merged);
    return {
      user_id: saved.userId,
      preferences: saved.preferences,
      updated_at: saved.updatedAt.toISOString(),
    };
  }

  async createForUser(input: {
    userId: string;
    type: NotificationType;
    ticketId: string | null;
    payload: Record<string, unknown>;
  }): Promise<NotificationEntity | null> {
    const inAppEnabled = await this.isChannelEnabled(input.userId, input.type, 'in_app');
    if (!inAppEnabled) {
      return null;
    }

    const created = await this.repo.create(input);
    this.events.emit('notification.created', {
      userId: created.userId,
      notification: {
        id: created.id,
        user_id: created.userId,
        type: created.type,
        ticket_id: created.ticketId,
        payload: created.payload,
        is_read: created.isRead,
        read_at: created.readAt ? created.readAt.toISOString() : null,
        created_at: created.createdAt.toISOString(),
      },
    });
    return created;
  }

  async listForUser(
    actor: AuthenticatedUser,
    query: ListNotificationsQuery,
  ): Promise<CursorNotificationsPage> {
    return this.repo.listByUser({
      userId: actor.id,
      isRead: query.is_read,
      cursor: query.cursor,
      limit: query.limit,
    });
  }

  async markRead(
    actor: AuthenticatedUser,
    input: MarkNotificationsReadRequest,
  ): Promise<{ marked_count: number; unread_count: number }> {
    const markedCount = await this.repo.markRead(
      actor.id,
      { ids: input.ids, all: input.all },
      new Date(),
    );
    const unreadCount = await this.repo.countUnread(actor.id);
    return { marked_count: markedCount, unread_count: unreadCount };
  }

  async getUnreadCount(actor: AuthenticatedUser): Promise<{ unread_count: number }> {
    const unreadCount = await this.repo.countUnread(actor.id);
    return { unread_count: unreadCount };
  }
}
