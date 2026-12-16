/* eslint-disable no-restricted-syntax -- legacy cross-collection privacy ops; tracked for S6.3 tenant-scoped refactor */
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type {
  AttachmentUploaderType,
  ChannelType,
  ContactDataExportResponse,
  MessageSenderType,
  MessageType,
  TicketPriority,
  TicketStatus,
} from '@kconnect/shared';
import { Types, type Connection } from 'mongoose';
import {
  ANONYMIZED_CONTACT_NAME,
  REDACTED_MESSAGE_CONTENT,
  REDACTED_SUBJECT,
  RETENTION_REDACTED_CONTENT,
} from '../domain/privacy.constants';
import type {
  ContactErasureSummary,
  PrivacyRepository,
  RetentionSweepInput,
  RetentionSweepSummary,
} from '../domain/privacy.repository';

function tenantFilter() {
  const id = TenantContext.get()?.workspaceId;
  return id ? { workspace_id: new Types.ObjectId(id) } : {};
}

interface RawContactDoc {
  _id: Types.ObjectId;
  external_id: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  visitor_ids: string[];
  is_identity_verified: boolean;
  locale: string | null;
  custom_fields: Record<string, unknown>;
  notes: string;
  last_seen_at: Date;
  last_context: Record<string, unknown>;
  ticket_count: number;
  is_blocked: boolean;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface RawTicketDoc {
  _id: Types.ObjectId;
  code: string;
  subject: string;
  channel_type: ChannelType;
  status: TicketStatus;
  priority: TicketPriority;
  created_at: Date;
  first_response_at: Date | null;
  resolved_at: Date | null;
  closed_at: Date | null;
}

interface RawMessageDoc {
  _id: Types.ObjectId;
  ticket_id: Types.ObjectId;
  sender_type: MessageSenderType;
  type: MessageType;
  content: string;
  created_at: Date;
}

interface RawAttachmentDoc {
  _id: Types.ObjectId;
  ticket_id: Types.ObjectId | null;
  message_id: Types.ObjectId | null;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  uploaded_by_type: AttachmentUploaderType;
  created_at: Date;
}

interface RawCsatDoc {
  _id: Types.ObjectId;
  ticket_id: Types.ObjectId;
  rating: number;
  comment: string | null;
  submitted_at: Date;
}

@Injectable()
export class PrivacyMongoRepository implements PrivacyRepository {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  private async getDb() {
    if (!this.connection.db) {
      await this.connection.asPromise();
    }
    const db = this.connection.db;
    if (!db) {
      throw new Error('MongoDB connection is not initialized');
    }
    return db;
  }

  async exportContactData(
    contactId: string,
    dpoContactEmail: string | null,
    now: Date,
  ): Promise<ContactDataExportResponse | null> {
    if (!Types.ObjectId.isValid(contactId)) return null;
    const db = await this.getDb();
    const oid = new Types.ObjectId(contactId);

    const contact = await db
      .collection<RawContactDoc>('contacts')
      .findOne({ ...tenantFilter(), _id: oid, deleted_at: null });
    if (!contact) return null;

    const tickets = await db
      .collection<RawTicketDoc>('tickets')
      .find({ ...tenantFilter(), contact_id: oid, deleted_at: null })
      .sort({ created_at: 1 })
      .toArray();
    const ticketIds = tickets.map((t) => t._id);

    const [messages, attachments, csatResponses] = await Promise.all([
      ticketIds.length > 0
        ? db
            .collection<RawMessageDoc>('ticket_messages')
            .find({
              ...tenantFilter(),
              ticket_id: { $in: ticketIds },
              is_internal: false,
              deleted_at: null,
            })
            .sort({ created_at: 1 })
            .toArray()
        : Promise.resolve([]),
      db
        .collection<RawAttachmentDoc>('attachments')
        .find({
          ...tenantFilter(),
          deleted_at: null,
          $or: [
            ...(ticketIds.length > 0 ? [{ ticket_id: { $in: ticketIds } }] : []),
            { uploaded_by_type: 'contact', uploaded_by_id: oid },
          ],
        })
        .sort({ created_at: 1 })
        .toArray(),
      db
        .collection<RawCsatDoc>('csat_responses')
        .find({ ...tenantFilter(), contact_id: oid })
        .sort({ submitted_at: 1 })
        .toArray(),
    ]);

    return {
      exported_at: now.toISOString(),
      dpo_contact_email: dpoContactEmail,
      contact: {
        id: contact._id.toHexString(),
        external_id: contact.external_id ?? null,
        name: contact.name ?? null,
        email: contact.email ?? null,
        phone: contact.phone ?? null,
        avatar_url: contact.avatar_url ?? null,
        visitor_ids: Array.isArray(contact.visitor_ids) ? contact.visitor_ids : [],
        is_identity_verified: Boolean(contact.is_identity_verified),
        locale: contact.locale ?? null,
        custom_fields: contact.custom_fields ?? {},
        notes: contact.notes ?? '',
        last_seen_at: contact.last_seen_at.toISOString(),
        last_context: contact.last_context ?? {},
        ticket_count: contact.ticket_count ?? 0,
        is_blocked: Boolean(contact.is_blocked),
        created_at: contact.created_at.toISOString(),
        updated_at: contact.updated_at.toISOString(),
      },
      tickets: tickets.map((t) => ({
        id: t._id.toHexString(),
        code: t.code,
        subject: t.subject,
        channel_type: t.channel_type,
        status: t.status,
        priority: t.priority,
        created_at: t.created_at.toISOString(),
        first_response_at: t.first_response_at ? t.first_response_at.toISOString() : null,
        resolved_at: t.resolved_at ? t.resolved_at.toISOString() : null,
        closed_at: t.closed_at ? t.closed_at.toISOString() : null,
      })),
      messages: messages.map((m) => ({
        id: m._id.toHexString(),
        ticket_id: m.ticket_id.toHexString(),
        sender_type: m.sender_type,
        type: m.type,
        content: m.content,
        created_at: m.created_at.toISOString(),
      })),
      attachments: attachments.map((a) => ({
        id: a._id.toHexString(),
        ticket_id: a.ticket_id ? a.ticket_id.toHexString() : null,
        message_id: a.message_id ? a.message_id.toHexString() : null,
        original_name: a.original_name,
        mime_type: a.mime_type,
        size_bytes: a.size_bytes,
        uploaded_by_type: a.uploaded_by_type,
        created_at: a.created_at.toISOString(),
      })),
      csat_responses: csatResponses.map((c) => ({
        id: c._id.toHexString(),
        ticket_id: c.ticket_id.toHexString(),
        rating: c.rating,
        comment: c.comment ?? null,
        submitted_at: c.submitted_at.toISOString(),
      })),
    };
  }

  async eraseContactPersonalData(
    contactId: string,
    now: Date,
  ): Promise<ContactErasureSummary | null> {
    if (!Types.ObjectId.isValid(contactId)) return null;
    const db = await this.getDb();
    const oid = new Types.ObjectId(contactId);

    const contact = await db
      .collection<RawContactDoc>('contacts')
      .findOne({ ...tenantFilter(), _id: oid, deleted_at: null });
    if (!contact) return null;

    // 1. Anonymize contact record while preserving _id & aggregate ticket_count
    await db.collection('contacts').updateOne(
      { ...tenantFilter(), _id: oid },
      {
        $set: {
          name: ANONYMIZED_CONTACT_NAME,
          email: null,
          phone: null,
          avatar_url: null,
          external_id: null,
          visitor_ids: [],
          is_identity_verified: false,
          custom_fields: {},
          notes: '',
          last_context: {
            page_url: null,
            referrer: null,
            user_agent: null,
            ip_hash: null,
            country: null,
            device_type: 'unknown',
          },
          updated_at: now,
        },
      },
    );

    // 2. Find all tickets belonging to contact and strip PII while keeping aggregate reporting metrics
    const tickets = await db
      .collection<{ _id: Types.ObjectId }>('tickets')
      .find({ ...tenantFilter(), contact_id: oid }, { projection: { _id: 1 } })
      .toArray();
    const ticketIds = tickets.map((t) => t._id);

    if (ticketIds.length > 0) {
      await db.collection('tickets').updateMany(
        { ...tenantFilter(), _id: { $in: ticketIds } },
        {
          $set: {
            subject: REDACTED_SUBJECT,
            last_message_preview: REDACTED_MESSAGE_CONTENT,
            custom_fields: {},
            source_meta: {
              page_url: null,
              referrer: null,
              user_agent: null,
              ip_hash: null,
              country: null,
              device_type: 'unknown',
              language: null,
            },
            updated_at: now,
          },
        },
      );
    }

    // 3. Redact message contents on those tickets
    let messagesRedacted = 0;
    if (ticketIds.length > 0) {
      const msgResult = await db.collection('ticket_messages').updateMany(
        {
          ...tenantFilter(),
          ticket_id: { $in: ticketIds },
          deleted_at: null,
          content: { $ne: REDACTED_MESSAGE_CONTENT },
        },
        {
          $set: {
            content: REDACTED_MESSAGE_CONTENT,
            content_html: null,
            attachment_ids: [],
            metadata: {},
            updated_at: now,
          },
        },
      );
      messagesRedacted = msgResult.modifiedCount;
    }

    // 4. Mark all attachments linked to these tickets or uploaded by this contact as deleted
    const attachmentFilter = {
      ...tenantFilter(),
      deleted_at: null,
      $or: [
        ...(ticketIds.length > 0 ? [{ ticket_id: { $in: ticketIds } }] : []),
        { uploaded_by_type: 'contact', uploaded_by_id: oid },
      ],
    };
    const attachments = await db
      .collection<{ _id: Types.ObjectId; storage_path: string }>('attachments')
      .find(attachmentFilter, { projection: { _id: 1, storage_path: 1 } })
      .toArray();

    if (attachments.length > 0) {
      await db.collection('attachments').updateMany(
        { ...tenantFilter(), _id: { $in: attachments.map((a) => a._id) } },
        {
          $set: {
            original_name: 'redacted',
            deleted_at: now,
            updated_at: now,
          },
        },
      );
    }

    // 5. Redact free-text CSAT comments while keeping numeric ratings for aggregate reports
    const csatResult = await db
      .collection('csat_responses')
      .updateMany(
        { ...tenantFilter(), contact_id: oid, comment: { $type: 'string', $ne: '' } },
        { $set: { comment: null, updated_at: now } },
      );

    return {
      ticketsAffected: ticketIds.length,
      messagesRedacted,
      attachments: attachments.map((a) => ({
        id: a._id.toHexString(),
        storagePath: a.storage_path,
      })),
      csatCommentsRedacted: csatResult.modifiedCount,
    };
  }

  async runRetentionSweep(input: RetentionSweepInput): Promise<RetentionSweepSummary> {
    const db = await this.getDb();

    // 1. Redact message contents & attachments on tickets closed before ticketCutoff (idempotent)
    const expiredTickets = await db
      .collection<{ _id: Types.ObjectId }>('tickets')
      .find(
        {
          ...tenantFilter(),
          status: 'closed',
          closed_at: { $lte: input.ticketCutoff },
          deleted_at: null,
        },
        { projection: { _id: 1 } },
      )
      .toArray();
    const expiredTicketIds = expiredTickets.map((t) => t._id);

    let messagesRedacted = 0;
    let ticketsRedacted = 0;
    let attachments: Array<{ id: string; storagePath: string }> = [];

    if (expiredTicketIds.length > 0) {
      const msgRes = await db.collection('ticket_messages').updateMany(
        {
          ...tenantFilter(),
          ticket_id: { $in: expiredTicketIds },
          deleted_at: null,
          content: { $nin: [RETENTION_REDACTED_CONTENT, REDACTED_MESSAGE_CONTENT] },
        },
        {
          $set: {
            content: RETENTION_REDACTED_CONTENT,
            content_html: null,
            attachment_ids: [],
            metadata: {},
            updated_at: input.now,
          },
        },
      );
      messagesRedacted = msgRes.modifiedCount;

      const ticketRes = await db.collection('tickets').updateMany(
        {
          ...tenantFilter(),
          _id: { $in: expiredTicketIds },
          last_message_preview: { $nin: [RETENTION_REDACTED_CONTENT, REDACTED_MESSAGE_CONTENT] },
        },
        {
          $set: {
            last_message_preview: RETENTION_REDACTED_CONTENT,
            source_meta: {
              page_url: null,
              referrer: null,
              user_agent: null,
              ip_hash: null,
              country: null,
              device_type: 'unknown',
              language: null,
            },
            updated_at: input.now,
          },
        },
      );
      ticketsRedacted = ticketRes.modifiedCount;

      const expiredAttachments = await db
        .collection<{ _id: Types.ObjectId; storage_path: string }>('attachments')
        .find(
          { ...tenantFilter(), ticket_id: { $in: expiredTicketIds }, deleted_at: null },
          { projection: { _id: 1, storage_path: 1 } },
        )
        .toArray();
      if (expiredAttachments.length > 0) {
        await db
          .collection('attachments')
          .updateMany(
            { ...tenantFilter(), _id: { $in: expiredAttachments.map((a) => a._id) } },
            { $set: { original_name: 'redacted', deleted_at: input.now, updated_at: input.now } },
          );
        attachments = expiredAttachments.map((a) => ({
          id: a._id.toHexString(),
          storagePath: a.storage_path,
        }));
      }
    }

    // 2. Purge anonymous visitors with zero tickets inactive past anonContactCutoff
    const anonResult = await db.collection('contacts').deleteMany({
      ...tenantFilter(),
      email: null,
      external_id: null,
      phone: null,
      ticket_count: 0,
      last_seen_at: { $lte: input.anonContactCutoff },
    });

    // 3. Purge old notifications & automation_runs past configured retention
    const [notifResult, runsResult] = await Promise.all([
      db
        .collection('notifications')
        .deleteMany({ ...tenantFilter(), created_at: { $lte: input.notificationsCutoff } }),
      db
        .collection('automation_runs')
        .deleteMany({ ...tenantFilter(), created_at: { $lte: input.automationRunsCutoff } }),
    ]);

    return {
      ticketsRedacted,
      messagesRedacted,
      attachments,
      anonymousContactsPurged: anonResult.deletedCount,
      notificationsPurged: notifResult.deletedCount,
      automationRunsPurged: runsResult.deletedCount,
    };
  }
}
