import type { ContactDataExportResponse } from '@kconnect/shared';

export interface StoredAttachmentRef {
  id: string;
  storagePath: string;
}

export interface ContactErasureSummary {
  ticketsAffected: number;
  messagesRedacted: number;
  attachments: StoredAttachmentRef[];
  csatCommentsRedacted: number;
}

export interface RetentionSweepInput {
  now: Date;
  ticketCutoff: Date;
  anonContactCutoff: Date;
  notificationsCutoff: Date;
  automationRunsCutoff: Date;
}

export interface RetentionSweepSummary {
  ticketsRedacted: number;
  messagesRedacted: number;
  attachments: StoredAttachmentRef[];
  anonymousContactsPurged: number;
  notificationsPurged: number;
  automationRunsPurged: number;
}

export const PRIVACY_REPOSITORY = Symbol('PRIVACY_REPOSITORY');

export interface PrivacyRepository {
  exportContactData(
    contactId: string,
    dpoContactEmail: string | null,
    now: Date,
  ): Promise<ContactDataExportResponse | null>;
  eraseContactPersonalData(contactId: string, now: Date): Promise<ContactErasureSummary | null>;
  runRetentionSweep(input: RetentionSweepInput): Promise<RetentionSweepSummary>;
}
