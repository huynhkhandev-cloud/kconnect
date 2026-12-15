import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  DOMAIN_EVENTS,
  type QuotaThresholdEvent,
} from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../../workspaces';

export interface QuotaAlertRecord {
  workspaceId: string;
  featureKey: string;
  bucketKey: string;
  level: 'warning_80' | 'exhausted_100';
  periodKey: string;
  recipientEmails: string[];
  sentAt: Date;
}

/**
 * Listens for 80% quota warnings and 100% quota exhaustions, deduplicating notifications
 * per (workspace, bucket, period, level) and emailing workspace owners/admins (T6.6.4).
 */
@Injectable()
export class QuotaNotificationListener {
  private readonly logger = new Logger(QuotaNotificationListener.name);
  private readonly sentKeys = new Set<string>();
  private readonly deliveredAlerts: QuotaAlertRecord[] = [];

  constructor(
    @Optional()
    @Inject(WORKSPACE_REPOSITORY)
    private readonly workspaceRepo?: WorkspaceRepository,
    @Optional()
    @Inject(USER_REPOSITORY)
    private readonly userRepo?: UserRepository,
    @Optional()
    @Inject(MAIL_PORT)
    private readonly mail?: MailPort,
  ) {}

  getDeliveredAlerts(): readonly QuotaAlertRecord[] {
    return [...this.deliveredAlerts];
  }

  clearDeliveredAlerts(): void {
    this.sentKeys.clear();
    this.deliveredAlerts.length = 0;
  }

  @OnEvent(DOMAIN_EVENTS.QUOTA_WARNING)
  async onQuotaWarning(event: QuotaThresholdEvent): Promise<void> {
    await this.handleThreshold(event);
  }

  @OnEvent(DOMAIN_EVENTS.QUOTA_EXHAUSTED)
  async onQuotaExhausted(event: QuotaThresholdEvent): Promise<void> {
    await this.handleThreshold(event);
  }

  private async handleThreshold(event: QuotaThresholdEvent): Promise<void> {
    const key = `${event.workspaceId}:${event.bucketKey}:${event.periodKey}:${event.level}`;
    if (this.sentKeys.has(key)) {
      return;
    }
    this.sentKeys.add(key);

    const recipientEmails: string[] = [];
    if (this.workspaceRepo && this.userRepo) {
      try {
        const members = await this.workspaceRepo.listMembersByWorkspace(event.workspaceId);
        const adminMembers = members.filter(
          (m) => m.status === 'active' && (m.role === 'owner' || m.role === 'admin'),
        );
        for (const member of adminMembers) {
          const user = await this.userRepo.findById(member.userId);
          if (user?.email) {
            recipientEmails.push(user.email);
          }
        }
      } catch (err) {
        this.logger.warn(
          { err, workspaceId: event.workspaceId },
          'Failed to resolve quota recipients',
        );
      }
    }

    const isExhausted = event.level === 'exhausted_100';
    const subject = isExhausted
      ? `[KConnect] Quota exhausted: ${event.featureKey} (${event.used}/${event.granted})`
      : `[KConnect] Quota warning (${event.percent}%): ${event.featureKey}`;
    const text = isExhausted
      ? `Your workspace has used 100% of its ${event.featureKey} allowance (${event.used}/${event.granted}). Upgrade or purchase a top-up pack in Settings -> Billing.`
      : `Your workspace has reached ${event.percent}% of its ${event.featureKey} allowance (${event.used}/${event.granted}).`;

    for (const email of recipientEmails) {
      try {
        await this.mail?.send({
          to: email,
          subject,
          text,
          html: `<p>${text}</p>`,
        });
      } catch (err) {
        this.logger.warn({ err, email }, 'Failed to send quota threshold email');
      }
    }

    this.deliveredAlerts.push({
      workspaceId: event.workspaceId,
      featureKey: event.featureKey,
      bucketKey: event.bucketKey,
      level: event.level,
      periodKey: event.periodKey,
      recipientEmails,
      sentAt: new Date(),
    });
  }
}
