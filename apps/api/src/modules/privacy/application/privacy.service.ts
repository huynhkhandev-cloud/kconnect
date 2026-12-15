import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  ContactDataExportResponse,
  ContactErasureResponse,
  RetentionRunResult,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import { STORAGE_PORT, type StoragePort } from '../../../common/storage/storage.port';
import { AppSettingsService } from '../../settings';
import {
  DEFAULT_ANONYMOUS_CONTACTS_DAYS,
  DEFAULT_AUTOMATION_RUNS_DAYS,
  DEFAULT_NOTIFICATIONS_DAYS,
  DEFAULT_TICKETS_RETENTION_MONTHS,
} from '../domain/privacy.constants';
import { PRIVACY_REPOSITORY, type PrivacyRepository } from '../domain/privacy.repository';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

@Injectable()
export class PrivacyService {
  private readonly logger = new Logger(PrivacyService.name);

  constructor(
    @Inject(PRIVACY_REPOSITORY)
    private readonly repo: PrivacyRepository,
    private readonly appSettings: AppSettingsService,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(STORAGE_PORT)
    private readonly storage?: StoragePort,
  ) {}

  async exportContactData(
    actor: AuthenticatedUser,
    contactId: string,
    auditCtx: HttpAuditContext,
  ): Promise<ContactDataExportResponse> {
    const now = new Date();
    const dpoEmail = await this.appSettings.getValue<string | null>(
      'privacy.dpo_contact_email',
      null,
    );
    const bundle = await this.repo.exportContactData(contactId, dpoEmail, now);
    if (!bundle) {
      throw new AppError('contact_not_found', 'Contact not found');
    }

    const auditEvent: AuditRecordEvent = {
      actorType: 'user',
      actorId: actor.id,
      action: 'contact.data_exported',
      entityType: 'contact',
      entityId: contactId,
      changes: {
        before: null,
        after: {
          tickets_count: bundle.tickets.length,
          messages_count: bundle.messages.length,
          attachments_count: bundle.attachments.length,
          csat_count: bundle.csat_responses.length,
        },
      },
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    };
    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, auditEvent);

    return bundle;
  }

  async eraseContactPersonalData(
    actor: AuthenticatedUser,
    contactId: string,
    auditCtx: HttpAuditContext,
  ): Promise<ContactErasureResponse> {
    const now = new Date();
    const summary = await this.repo.eraseContactPersonalData(contactId, now);
    if (!summary) {
      throw new AppError('contact_not_found', 'Contact not found');
    }

    await this.deletePhysicalAttachments(summary.attachments);

    const response: ContactErasureResponse = {
      contact_id: contactId,
      tickets_affected: summary.ticketsAffected,
      messages_redacted: summary.messagesRedacted,
      attachments_removed: summary.attachments.length,
      csat_comments_redacted: summary.csatCommentsRedacted,
      erased_at: now.toISOString(),
    };

    const auditEvent: AuditRecordEvent = {
      actorType: 'user',
      actorId: actor.id,
      action: 'contact.personal_data_erased',
      entityType: 'contact',
      entityId: contactId,
      changes: {
        before: null,
        after: {
          tickets_affected: response.tickets_affected,
          messages_redacted: response.messages_redacted,
          attachments_removed: response.attachments_removed,
          csat_comments_redacted: response.csat_comments_redacted,
        },
      },
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    };
    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, auditEvent);

    return response;
  }

  async runRetentionSweep(now = new Date()): Promise<RetentionRunResult> {
    const [ticketsMonths, anonDays, notificationsDays, automationRunsDays] = await Promise.all([
      this.appSettings.getValue<number>(
        'retention.tickets_months',
        DEFAULT_TICKETS_RETENTION_MONTHS,
      ),
      this.appSettings.getValue<number>(
        'retention.anonymous_contacts_days',
        DEFAULT_ANONYMOUS_CONTACTS_DAYS,
      ),
      this.appSettings.getValue<number>('retention.notifications_days', DEFAULT_NOTIFICATIONS_DAYS),
      this.appSettings.getValue<number>(
        'retention.automation_runs_days',
        DEFAULT_AUTOMATION_RUNS_DAYS,
      ),
    ]);

    const ticketCutoff = new Date(now.getTime());
    ticketCutoff.setUTCMonth(ticketCutoff.getUTCMonth() - ticketsMonths);

    const anonContactCutoff = new Date(now.getTime() - anonDays * MS_PER_DAY);
    const notificationsCutoff = new Date(now.getTime() - notificationsDays * MS_PER_DAY);
    const automationRunsCutoff = new Date(now.getTime() - automationRunsDays * MS_PER_DAY);

    const summary = await this.repo.runRetentionSweep({
      now,
      ticketCutoff,
      anonContactCutoff,
      notificationsCutoff,
      automationRunsCutoff,
    });

    await this.deletePhysicalAttachments(summary.attachments);

    const result: RetentionRunResult = {
      ran_at: now.toISOString(),
      tickets_redacted: summary.ticketsRedacted,
      messages_redacted: summary.messagesRedacted,
      attachments_removed: summary.attachments.length,
      anonymous_contacts_purged: summary.anonymousContactsPurged,
      notifications_purged: summary.notificationsPurged,
      automation_runs_purged: summary.automationRunsPurged,
    };

    const totalChanges =
      result.tickets_redacted +
      result.messages_redacted +
      result.attachments_removed +
      result.anonymous_contacts_purged +
      result.notifications_purged +
      result.automation_runs_purged;

    if (totalChanges > 0) {
      const auditEvent: AuditRecordEvent = {
        actorType: 'system',
        actorId: null,
        action: 'privacy.retention_sweep_completed',
        entityType: 'system',
        entityId: null,
        changes: {
          before: null,
          after: result,
        },
        ip: null,
        userAgent: null,
        requestId: null,
      };
      this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, auditEvent);
    }

    return result;
  }

  private async deletePhysicalAttachments(
    attachments: readonly { id: string; storagePath: string }[],
  ): Promise<void> {
    if (!this.storage || attachments.length === 0) return;
    for (const attachment of attachments) {
      try {
        await this.storage.delete(attachment.storagePath);
      } catch (err) {
        this.logger.warn(
          { err, attachment_id: attachment.id },
          'Failed to remove attachment file during privacy erasure/retention (continuing)',
        );
      }
    }
  }
}
