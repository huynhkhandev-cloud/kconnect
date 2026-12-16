import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type {
  ContactRecentTicketSummary,
  LiveBoardQuery,
  TicketCountsResponse,
  TicketPriority,
  TicketSort,
  TicketStatus,
} from '@kconnect/shared';
import { Connection, Model, trusted, Types, type ClientSession } from 'mongoose';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { applySoftDeleteFilter } from '../../../infrastructure/database/base-repository.util';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import { AuditLogMongoRepository } from '../../audit';
import type { ContactTicketsCursorPage, ContactTicketsLookupPort } from '../../contacts';
import type { TeamOpenTicketsChecker } from '../../teams';
import {
  formatTicketCode,
  truncateMessagePreview,
  type TicketEntity,
  type TicketSlaStateEntity,
} from '../domain/ticket.entity';
import type {
  CreateTicketActivityInput,
  TicketActivityEntity,
} from '../domain/ticket-activity.entity';
import type {
  ApplyPublicMessageCountersInput,
  AtomicAssignmentUpdateInput,
  AtomicAssignmentUpdateResult,
  CreateTicketWithFirstMessageInput,
  CursorTicketsPage,
  ListTicketsFilter,
  LiveTicketSnapshot,
  TicketRepository,
  UpdateTicketOptimisticPatch,
} from '../domain/ticket.repository';
import { HydratedTicketDocument, TicketDocument } from './schemas/ticket.schema';
import {
  HydratedTicketActivityDocument,
  TicketActivityDocument,
} from './schemas/ticket-activity.schema';
import {
  HydratedTicketMessageDocument,
  TicketMessageDocument,
} from './schemas/ticket-message.schema';
import { mapTicketActivityDocToEntity, mapTicketDocToEntity } from './ticket.mapper';

interface CursorPayload {
  sort: TicketSort;
  v: string | null;
  id: string;
}

const OPEN_TICKET_STATUSES: readonly TicketStatus[] = ['new', 'open', 'pending'];

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(raw: string, expectedSort: TicketSort): CursorPayload {
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    ) as Partial<CursorPayload>;
    if (
      parsed.sort !== expectedSort ||
      typeof parsed.id !== 'string' ||
      !isValidObjectId(parsed.id) ||
      (parsed.v !== null && typeof parsed.v !== 'string')
    ) {
      throw new Error('Invalid cursor fields');
    }
    return { sort: parsed.sort, v: parsed.v, id: parsed.id };
  } catch {
    throw new AppError('validation_failed', 'Invalid pagination cursor');
  }
}

function parseSortSpec(sort: TicketSort): {
  field: 'last_message_at' | 'created_at' | 'priority' | 'sla.first_response_due_at';
  dir: 1 | -1;
  isDate: boolean;
} {
  const desc = sort.startsWith('-');
  const rawField = (desc ? sort.slice(1) : sort) as
    'last_message_at' | 'created_at' | 'priority' | 'sla.first_response_due_at';
  return {
    field: rawField,
    dir: desc ? -1 : 1,
    isDate: rawField !== 'priority',
  };
}

function extractSortValue(ticket: TicketEntity, sort: TicketSort): string | null {
  const { field } = parseSortSpec(sort);
  switch (field) {
    case 'last_message_at':
      return ticket.lastMessageAt.toISOString();
    case 'created_at':
      return ticket.createdAt.toISOString();
    case 'priority':
      return ticket.priority;
    case 'sla.first_response_due_at':
      return ticket.sla.firstResponseDueAt ? ticket.sla.firstResponseDueAt.toISOString() : null;
  }
}

function buildVisibilityConditions(actor: AuthenticatedUser): Record<string, unknown>[] {
  if (actor.role === 'admin' || actor.role === 'manager') {
    return [];
  }
  const branches: Record<string, unknown>[] = [];
  if (isValidObjectId(actor.id)) {
    branches.push({ assignee_id: new Types.ObjectId(actor.id) });
  }
  const teamObjectIds = actor.teamMemberships
    .map((m) => m.teamId)
    .filter(isValidObjectId)
    .map((id) => new Types.ObjectId(id));
  if (teamObjectIds.length > 0) {
    branches.push({ team_id: trusted({ $in: teamObjectIds }) });
  }
  if (branches.length === 0) {
    // Agent with no team memberships only sees tickets explicitly assigned to them
    return [{ assignee_id: new Types.ObjectId('000000000000000000000000') }];
  }
  return [{ $or: trusted(branches) }];
}

function toRecentSummary(ticket: TicketEntity): ContactRecentTicketSummary {
  return {
    id: ticket.id,
    code: ticket.code,
    subject: ticket.subject,
    status: ticket.status,
    priority: ticket.priority,
    created_at: ticket.createdAt.toISOString(),
    last_message_at: ticket.lastMessageAt.toISOString(),
  };
}

@Injectable()
export class TicketMongoRepository
  implements TicketRepository, ContactTicketsLookupPort, TeamOpenTicketsChecker
{
  constructor(
    @InjectConnection()
    private readonly connection: Connection,
    @InjectModel(TicketDocument.name)
    private readonly ticketModel: Model<HydratedTicketDocument>,
    @InjectModel(TicketActivityDocument.name)
    private readonly activityModel: Model<HydratedTicketActivityDocument>,
    @InjectModel(TicketMessageDocument.name)
    private readonly messageModel: Model<HydratedTicketMessageDocument>,
    private readonly audit: AuditLogMongoRepository,
  ) {}

  async nextTicketCode(): Promise<string> {
    const workspaceId = TenantContext.get()?.workspaceId;
    const counterId = workspaceId ? `ws:${workspaceId}:ticket_code` : 'ticket_code';
    // eslint-disable-next-line no-restricted-syntax -- workspace-namespaced ticket_code counter (T6.3.3)
    const result = await this.connection
      .collection<{ _id: string; seq: number }>('counters')
      .findOneAndUpdate(
        { _id: counterId },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after' },
      );
    const seq = result?.seq ?? 1;
    return formatTicketCode(seq);
  }

  async findTicketByClientMessageId(
    contactId: string,
    channelId: string,
    clientMessageId: string,
  ): Promise<TicketEntity | null> {
    if (!isValidObjectId(contactId) || !isValidObjectId(channelId) || !clientMessageId.trim()) {
      return null;
    }
    const existingMsg = await this.messageModel
      .findOne({ client_message_id: clientMessageId.trim() })
      .exec();
    if (!existingMsg) {
      return null;
    }
    const doc = await this.ticketModel
      .findOne(
        applySoftDeleteFilter({
          _id: existingMsg.ticket_id,
          contact_id: new Types.ObjectId(contactId),
          channel_id: new Types.ObjectId(channelId),
        }),
      )
      .exec();
    return doc ? mapTicketDocToEntity(doc) : null;
  }

  async createWithFirstMessage(
    input: CreateTicketWithFirstMessageInput,
  ): Promise<{ ticket: TicketEntity; firstMessageId: string }> {
    const now = new Date();
    const isContactSender = input.firstMessage.senderType === 'contact';
    const isAgentSender = input.firstMessage.senderType === 'agent';

    const executeWrite = async (
      session?: ClientSession,
    ): Promise<{ ticket: TicketEntity; firstMessageId: string }> => {
      const [ticketDoc] = await this.ticketModel.create(
        [
          {
            code: input.code,
            subject: input.subject,
            channel_id: new Types.ObjectId(input.channelId),
            channel_type: input.channelType,
            contact_id: new Types.ObjectId(input.contactId),
            status: input.status,
            priority: input.priority,
            category_id: input.categoryId ? new Types.ObjectId(input.categoryId) : null,
            tag_ids: input.tagIds.filter(isValidObjectId).map((id) => new Types.ObjectId(id)),
            team_id: input.teamId ? new Types.ObjectId(input.teamId) : null,
            assignee_id: input.assigneeId ? new Types.ObjectId(input.assigneeId) : null,
            assigned_at: input.assignedAt,
            queued_at: input.queuedAt,
            custom_fields: { ...input.customFields },
            source_meta: {
              page_url: input.sourceMeta.pageUrl,
              referrer: input.sourceMeta.referrer,
              user_agent: input.sourceMeta.userAgent,
              ip_hash: input.sourceMeta.ipHash,
              country: input.sourceMeta.country,
              device_type: input.sourceMeta.deviceType,
              language: input.sourceMeta.language,
            },
            last_message_at: now,
            last_message_preview: truncateMessagePreview(input.firstMessage.content),
            last_message_sender_type: input.firstMessage.senderType,
            last_customer_message_at: isContactSender ? now : null,
            message_count: 1,
            unread_agent_count: isContactSender ? 1 : 0,
            unread_contact_count: isAgentSender ? 1 : 0,
            first_response_at: isAgentSender ? now : null,
            related_ticket_id: input.relatedTicketId
              ? new Types.ObjectId(input.relatedTicketId)
              : null,
          },
        ],
        session ? { session } : undefined,
      );

      if (!ticketDoc) {
        throw new AppError('internal_error', 'Failed to create ticket document');
      }

      const [messageDoc] = await this.messageModel.create(
        [
          {
            ticket_id: ticketDoc._id,
            sender_type: input.firstMessage.senderType,
            sender_id: input.firstMessage.senderId
              ? new Types.ObjectId(input.firstMessage.senderId)
              : null,
            type: 'text',
            content: input.firstMessage.content,
            content_html: input.firstMessage.contentHtml ?? null,
            is_internal: false,
            attachment_ids: (input.firstMessage.attachmentIds ?? [])
              .filter(isValidObjectId)
              .map((id) => new Types.ObjectId(id)),
            client_message_id: input.firstMessage.clientMessageId ?? null,
            external_id: input.firstMessage.externalId ?? null,
            metadata: input.firstMessage.metadata ? { ...input.firstMessage.metadata } : {},
            delivery_status: 'sent',
          },
        ],
        session ? { session } : undefined,
      );

      if (!messageDoc) {
        throw new AppError('internal_error', 'Failed to create initial ticket message');
      }

      await this.activityModel.create(
        [
          {
            ticket_id: ticketDoc._id,
            type: 'created',
            actor_type: input.activityActorType,
            actor_id: input.activityActorId ? new Types.ObjectId(input.activityActorId) : null,
            payload: {
              code: input.code,
              status: input.status,
              priority: input.priority,
              ...(input.relatedTicketId ? { related_ticket_id: input.relatedTicketId } : {}),
            },
          },
        ],
        session ? { session } : undefined,
      );

      return {
        ticket: mapTicketDocToEntity(ticketDoc),
        firstMessageId: messageDoc._id.toHexString(),
      };
    };

    // Use replica-set transaction when supported; gracefully fall back on standalone
    const session = await this.connection.startSession();
    try {
      let result: { ticket: TicketEntity; firstMessageId: string } | undefined;
      await session.withTransaction(async () => {
        result = await executeWrite(session);
      });
      if (!result) {
        throw new AppError('internal_error', 'Transaction completed without ticket result');
      }
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Transaction numbers are only allowed on a replica set')) {
        return executeWrite();
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }

  async findById(id: string): Promise<TicketEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const doc = await this.ticketModel
      .findOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }))
      .exec();
    return doc ? mapTicketDocToEntity(doc) : null;
  }

  async findLatestActiveByContactAndChannel(
    contactId: string,
    channelId: string,
  ): Promise<TicketEntity | null> {
    if (!isValidObjectId(contactId) || !isValidObjectId(channelId)) {
      return null;
    }
    const doc = await this.ticketModel
      .findOne(
        applySoftDeleteFilter({
          contact_id: new Types.ObjectId(contactId),
          channel_id: new Types.ObjectId(channelId),
        }),
      )
      .sort({ created_at: -1, _id: -1 })
      .exec();
    return doc ? mapTicketDocToEntity(doc) : null;
  }

  private buildListQuery(
    actor: AuthenticatedUser,
    filter: ListTicketsFilter,
  ): Record<string, unknown> {
    const andClauses: Record<string, unknown>[] = [
      applySoftDeleteFilter({}),
      ...buildVisibilityConditions(actor),
    ];

    if (filter.status && filter.status.length > 0) {
      andClauses.push({ status: trusted({ $in: filter.status }) });
    }
    if (filter.priority && filter.priority.length > 0) {
      andClauses.push({ priority: trusted({ $in: filter.priority }) });
    }
    if (filter.slaStatus && filter.slaStatus.length > 0) {
      andClauses.push({ 'sla.status': trusted({ $in: filter.slaStatus }) });
    }
    if (filter.teamId && isValidObjectId(filter.teamId)) {
      andClauses.push({ team_id: new Types.ObjectId(filter.teamId) });
    }
    if (filter.channelId && isValidObjectId(filter.channelId)) {
      andClauses.push({ channel_id: new Types.ObjectId(filter.channelId) });
    }
    if (filter.categoryId && isValidObjectId(filter.categoryId)) {
      andClauses.push({ category_id: new Types.ObjectId(filter.categoryId) });
    }
    if (filter.contactId && isValidObjectId(filter.contactId)) {
      andClauses.push({ contact_id: new Types.ObjectId(filter.contactId) });
    }
    if (filter.tagIds && filter.tagIds.length > 0) {
      const tagOids = filter.tagIds.filter(isValidObjectId).map((id) => new Types.ObjectId(id));
      if (tagOids.length > 0) {
        andClauses.push({ tag_ids: trusted({ $in: tagOids }) });
      }
    }

    // View presets
    if (filter.view === 'mine' && isValidObjectId(actor.id)) {
      andClauses.push({ assignee_id: new Types.ObjectId(actor.id) });
    } else if (filter.view === 'unassigned') {
      andClauses.push({ assignee_id: null });
    } else if (filter.view === 'team') {
      const teamOids = actor.teamMemberships
        .map((m) => m.teamId)
        .filter(isValidObjectId)
        .map((id) => new Types.ObjectId(id));
      andClauses.push({
        team_id:
          teamOids.length > 0
            ? trusted({ $in: teamOids })
            : new Types.ObjectId('000000000000000000000000'),
      });
    }

    // Explicit assignee_id filter
    if (filter.assigneeId === 'me' && isValidObjectId(actor.id)) {
      andClauses.push({ assignee_id: new Types.ObjectId(actor.id) });
    } else if (filter.assigneeId === 'none') {
      andClauses.push({ assignee_id: null });
    } else if (filter.assigneeId && isValidObjectId(filter.assigneeId)) {
      andClauses.push({ assignee_id: new Types.ObjectId(filter.assigneeId) });
    }

    if (filter.createdFrom || filter.createdTo) {
      const range: Record<string, Date> = {};
      if (filter.createdFrom) range.$gte = filter.createdFrom;
      if (filter.createdTo) range.$lte = filter.createdTo;
      andClauses.push({ created_at: trusted(range) });
    }

    if (filter.q && filter.q.trim().length > 0) {
      const safeRegex = new RegExp(escapeRegexLiteral(filter.q.trim()), 'i');
      const orClauses: Record<string, unknown>[] = [
        { code: safeRegex },
        { subject: safeRegex },
        { last_message_preview: safeRegex },
      ];
      if (filter.contactIdsForSearch && filter.contactIdsForSearch.length > 0) {
        const contactOids = filter.contactIdsForSearch
          .filter(isValidObjectId)
          .map((id) => new Types.ObjectId(id));
        if (contactOids.length > 0) {
          orClauses.push({ contact_id: trusted({ $in: contactOids }) });
        }
      }
      andClauses.push({
        $or: trusted(orClauses),
      });
    }

    if (filter.cursor) {
      const decoded = decodeCursor(filter.cursor, filter.sort);
      const { field, dir, isDate } = parseSortSpec(filter.sort);
      const op = dir === -1 ? '$lt' : '$gt';
      const cursorOid = new Types.ObjectId(decoded.id);
      const cursorValue = decoded.v !== null ? (isDate ? new Date(decoded.v) : decoded.v) : null;

      if (cursorValue !== null) {
        andClauses.push({
          $or: trusted([
            { [field]: trusted({ [op]: cursorValue }) },
            { [field]: cursorValue, _id: trusted({ [op]: cursorOid }) },
          ]),
        });
      } else {
        andClauses.push({ _id: trusted({ [op]: cursorOid }) });
      }
    }

    return andClauses.length === 1 ? andClauses[0]! : { $and: trusted(andClauses) };
  }

  async list(actor: AuthenticatedUser, filter: ListTicketsFilter): Promise<CursorTicketsPage> {
    const query = this.buildListQuery(actor, filter);
    const { field, dir } = parseSortSpec(filter.sort);
    const sortSpec: Record<string, 1 | -1> = { [field]: dir, _id: dir };

    const docs = await this.ticketModel
      .find(query)
      .sort(sortSpec)
      .limit(filter.limit + 1)
      .exec();

    const hasMore = docs.length > filter.limit;
    const pageDocs = hasMore ? docs.slice(0, filter.limit) : docs;
    const items = pageDocs.map(mapTicketDocToEntity);
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeCursor({
            sort: filter.sort,
            v: extractSortValue(last, filter.sort),
            id: last.id,
          })
        : null;

    return { items, nextCursor, hasMore };
  }

  async explainInboxQuery(
    actor: AuthenticatedUser,
    filter: ListTicketsFilter,
  ): Promise<Record<string, unknown>> {
    const query = this.buildListQuery(actor, filter);
    const { field, dir } = parseSortSpec(filter.sort);
    const sortSpec: Record<string, 1 | -1> = { [field]: dir, _id: dir };
    const explained = await this.ticketModel
      .find(query)
      .sort(sortSpec)
      .limit(filter.limit + 1)
      .explain('executionStats');
    return explained as unknown as Record<string, unknown>;
  }

  async counts(actor: AuthenticatedUser): Promise<TicketCountsResponse> {
    const baseVisibility = [applySoftDeleteFilter({}), ...buildVisibilityConditions(actor)];
    const makeScoped = (extra?: Record<string, unknown>): Record<string, unknown> => {
      const clauses = extra ? [...baseVisibility, extra] : baseVisibility;
      return clauses.length === 1 ? clauses[0]! : { $and: trusted(clauses) };
    };

    const openStatusFilter = { status: trusted({ $in: [...OPEN_TICKET_STATUSES] }) };
    const userOid = isValidObjectId(actor.id) ? new Types.ObjectId(actor.id) : null;
    const teamOids = actor.teamMemberships
      .map((m) => m.teamId)
      .filter(isValidObjectId)
      .map((id) => new Types.ObjectId(id));

    const [mine, unassigned, team, all, statusRows] = await Promise.all([
      userOid
        ? this.ticketModel
            .countDocuments(makeScoped({ assignee_id: userOid, ...openStatusFilter }))
            .exec()
        : Promise.resolve(0),
      this.ticketModel
        .countDocuments(makeScoped({ assignee_id: null, ...openStatusFilter }))
        .exec(),
      teamOids.length > 0
        ? this.ticketModel
            .countDocuments(
              makeScoped({ team_id: trusted({ $in: teamOids }), ...openStatusFilter }),
            )
            .exec()
        : Promise.resolve(0),
      this.ticketModel.countDocuments(makeScoped(openStatusFilter)).exec(),
      this.ticketModel
        .aggregate<{ _id: TicketStatus; count: number }>([
          { $match: makeScoped() },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ])
        .exec(),
    ]);

    const byStatus: TicketCountsResponse['by_status'] = {
      new: 0,
      open: 0,
      pending: 0,
      resolved: 0,
      closed: 0,
    };
    for (const row of statusRows) {
      if (row._id in byStatus) {
        byStatus[row._id] = row.count;
      }
    }

    return {
      mine,
      unassigned,
      team,
      all,
      by_status: byStatus,
    };
  }

  async updateWithOptimisticLock(
    id: string,
    expectedVersion: number | undefined,
    patch: UpdateTicketOptimisticPatch,
  ): Promise<TicketEntity> {
    if (!isValidObjectId(id)) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }

    const $set: Record<string, unknown> = {};
    if (patch.subject !== undefined) $set.subject = patch.subject.trim();
    if (patch.priority !== undefined) $set.priority = patch.priority;
    if (patch.categoryId !== undefined) {
      $set.category_id = patch.categoryId ? new Types.ObjectId(patch.categoryId) : null;
    }
    if (patch.tagIds !== undefined) {
      $set.tag_ids = patch.tagIds.filter(isValidObjectId).map((tagId) => new Types.ObjectId(tagId));
    }
    if (patch.customFields !== undefined) $set.custom_fields = { ...patch.customFields };
    if (patch.status !== undefined) $set.status = patch.status;
    if (patch.resolvedAt !== undefined) $set.resolved_at = patch.resolvedAt;
    if (patch.closedAt !== undefined) $set.closed_at = patch.closedAt;
    if (patch.sla !== undefined) {
      $set.sla = {
        policy_id: patch.sla.policyId ? new Types.ObjectId(patch.sla.policyId) : null,
        first_response_due_at: patch.sla.firstResponseDueAt,
        resolution_due_at: patch.sla.resolutionDueAt,
        status: patch.sla.status,
        paused_at: patch.sla.pausedAt,
        paused_total_ms: patch.sla.pausedTotalMs,
        next_check_at: patch.sla.nextCheckAt,
      };
    }
    if (patch.teamId !== undefined) {
      $set.team_id = patch.teamId ? new Types.ObjectId(patch.teamId) : null;
    }
    if (patch.assigneeId !== undefined) {
      $set.assignee_id = patch.assigneeId ? new Types.ObjectId(patch.assigneeId) : null;
    }
    if (patch.assignedAt !== undefined) $set.assigned_at = patch.assignedAt;
    if (patch.queuedAt !== undefined) $set.queued_at = patch.queuedAt;

    const filter: Record<string, unknown> = applySoftDeleteFilter({
      _id: new Types.ObjectId(id),
    });
    if (expectedVersion !== undefined) {
      filter.version = expectedVersion;
    }

    const updated = await this.ticketModel
      .findOneAndUpdate(filter, { $set, $inc: { version: 1 } }, { returnDocument: 'after' })
      .exec();

    if (updated) {
      return mapTicketDocToEntity(updated);
    }

    const exists = await this.ticketModel
      .exists(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }))
      .exec();
    if (exists) {
      throw new AppError(
        'version_conflict',
        'Ticket was modified concurrently; reload the latest version and retry',
      );
    }
    throw new AppError('ticket_not_found', 'Ticket not found');
  }

  async claimAtomically(
    ticketId: string,
    assigneeId: string,
    now: Date,
  ): Promise<TicketEntity | null> {
    if (!isValidObjectId(ticketId) || !isValidObjectId(assigneeId)) {
      return null;
    }

    const updated = await this.ticketModel
      .findOneAndUpdate(
        applySoftDeleteFilter({
          _id: new Types.ObjectId(ticketId),
          assignee_id: null,
          status: trusted({ $in: [...OPEN_TICKET_STATUSES] }),
        }),
        [
          {
            $set: {
              assignee_id: new Types.ObjectId(assigneeId),
              assigned_at: now,
              queued_at: null,
              status: {
                $cond: [{ $eq: ['$status', 'new'] }, 'open', '$status'],
              },
              version: { $add: [{ $ifNull: ['$version', 0] }, 1] },
              updated_at: now,
            },
          },
        ],
        { returnDocument: 'after', updatePipeline: true },
      )
      .exec();

    return updated ? mapTicketDocToEntity(updated) : null;
  }

  async assignOrTransferAtomically(
    ticketId: string,
    input: AtomicAssignmentUpdateInput,
  ): Promise<AtomicAssignmentUpdateResult> {
    if (!isValidObjectId(ticketId)) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }

    const now = new Date();
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      _id: new Types.ObjectId(ticketId),
    });
    if (input.expectedVersion !== undefined) {
      filter.version = input.expectedVersion;
    }

    const setStage: Record<string, unknown> = {
      assignee_id: input.assigneeId ? new Types.ObjectId(input.assigneeId) : null,
      assigned_at: input.assignedAt,
      queued_at: input.queuedAt,
      version: { $add: [{ $ifNull: ['$version', 0] }, 1] },
      updated_at: now,
    };
    if (input.teamId !== undefined) {
      setStage.team_id = input.teamId ? new Types.ObjectId(input.teamId) : null;
    }
    if (input.openIfNew && input.assigneeId !== null) {
      setStage.status = {
        $cond: [{ $eq: ['$status', 'new'] }, 'open', '$status'],
      };
    }

    const runSwap = async (session?: ClientSession): Promise<AtomicAssignmentUpdateResult> => {
      const beforeDoc = await this.ticketModel
        .findOneAndUpdate(filter, [{ $set: setStage }], {
          returnDocument: 'before',
          updatePipeline: true,
          ...(session ? { session } : {}),
        })
        .exec();

      if (!beforeDoc) {
        const exists = await this.ticketModel
          .exists(applySoftDeleteFilter({ _id: new Types.ObjectId(ticketId) }))
          .session(session ?? null)
          .exec();
        if (exists) {
          throw new AppError(
            'version_conflict',
            'Ticket was modified concurrently; reload the latest version and retry',
          );
        }
        throw new AppError('ticket_not_found', 'Ticket not found');
      }

      const previous = mapTicketDocToEntity(beforeDoc);
      const nextStatus =
        input.openIfNew && input.assigneeId !== null && previous.status === 'new'
          ? 'open'
          : previous.status;

      const isActiveStatus =
        nextStatus === 'new' || nextStatus === 'open' || nextStatus === 'pending';

      if (isActiveStatus && previous.assigneeId !== input.assigneeId) {
        const workspaceId = TenantContext.get()?.workspaceId;
        // Keep both load changes in the same Mongo transaction as the assignment.
        // eslint-disable-next-line no-restricted-syntax -- atomic counter updates in this transaction
        const usersCol = this.connection.collection(workspaceId ? 'workspace_members' : 'users');
        const loadFilter = (userId: string) =>
          workspaceId
            ? { workspace_id: new Types.ObjectId(workspaceId), user_id: new Types.ObjectId(userId) }
            : { _id: new Types.ObjectId(userId), deleted_at: null };
        if (previous.assigneeId && isValidObjectId(previous.assigneeId)) {
          await usersCol.updateOne(
            loadFilter(previous.assigneeId),
            [
              {
                $set: {
                  open_ticket_count: {
                    $max: [0, { $add: [{ $ifNull: ['$open_ticket_count', 0] }, -1] }],
                  },
                },
              },
            ],
            session ? { session } : undefined,
          );
        }
        if (input.assigneeId && isValidObjectId(input.assigneeId)) {
          await usersCol.updateOne(
            loadFilter(input.assigneeId),
            [
              {
                $set: {
                  open_ticket_count: {
                    $max: [0, { $add: [{ $ifNull: ['$open_ticket_count', 0] }, 1] }],
                  },
                  last_assigned_at: now,
                },
              },
            ],
            session ? { session } : undefined,
          );
        }
      }

      const updated: TicketEntity = {
        ...previous,
        teamId: input.teamId !== undefined ? input.teamId : previous.teamId,
        assigneeId: input.assigneeId,
        assignedAt: input.assignedAt,
        queuedAt: input.queuedAt,
        status: nextStatus,
        version: previous.version + 1,
        updatedAt: now,
      };

      if (input.supervisorAudit) {
        await this.audit.create(input.supervisorAudit, session);
      }
      return { previous, updated };
    };

    const session = await this.connection.startSession();
    try {
      let result: AtomicAssignmentUpdateResult | undefined;
      await session.withTransaction(async () => {
        result = await runSwap(session);
      });
      if (!result) {
        throw new AppError('internal_error', 'Assignment transaction completed without result');
      }
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Transaction numbers are only allowed on a replica set')) {
        return runSwap();
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }

  async applyPublicMessageCounters(
    ticketId: string,
    input: ApplyPublicMessageCountersInput,
  ): Promise<TicketEntity | null> {
    if (!isValidObjectId(ticketId)) {
      return null;
    }
    const oid = new Types.ObjectId(ticketId);
    const $inc: Record<string, number> = {
      message_count: 1,
      version: 1,
    };
    if (input.incrementUnreadAgent) {
      $inc.unread_agent_count = input.incrementUnreadAgent;
    }
    if (input.incrementUnreadContact) {
      $inc.unread_contact_count = input.incrementUnreadContact;
    }

    const $set: Record<string, unknown> = {
      last_message_at: input.sentAt,
      last_message_preview: input.preview,
      last_message_sender_type: input.senderType,
    };
    if (input.senderType === 'contact') {
      $set.last_customer_message_at = input.sentAt;
    }

    const updated = await this.ticketModel
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: oid }),
        { $inc, $set },
        { returnDocument: 'after' },
      )
      .exec();

    if (updated && input.setFirstResponseAtIfNull && updated.first_response_at === null) {
      const withFirstResponse = await this.ticketModel
        .findOneAndUpdate(
          applySoftDeleteFilter({ _id: oid, first_response_at: null }),
          { $set: { first_response_at: input.setFirstResponseAtIfNull } },
          { returnDocument: 'after' },
        )
        .exec();
      if (withFirstResponse) {
        return mapTicketDocToEntity(withFirstResponse);
      }
    }

    return updated ? mapTicketDocToEntity(updated) : null;
  }

  async transitionStatusIfEquals(
    ticketId: string,
    expectedStatus: TicketStatus,
    nextStatus: TicketStatus,
  ): Promise<TicketEntity | null> {
    if (!isValidObjectId(ticketId)) {
      return null;
    }
    const updated = await this.ticketModel
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: new Types.ObjectId(ticketId), status: expectedStatus }),
        { $set: { status: nextStatus }, $inc: { version: 1 } },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? mapTicketDocToEntity(updated) : null;
  }

  async resetUnreadCounter(ticketId: string, audience: 'agent' | 'contact'): Promise<void> {
    if (!isValidObjectId(ticketId)) {
      return;
    }
    const field = audience === 'agent' ? 'unread_agent_count' : 'unread_contact_count';
    await this.ticketModel
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(ticketId) }), {
        $set: { [field]: 0 },
      })
      .exec();
  }

  async recordActivity(input: CreateTicketActivityInput): Promise<TicketActivityEntity> {
    const doc = await this.activityModel.create({
      ticket_id: new Types.ObjectId(input.ticketId),
      type: input.type,
      actor_type: input.actorType,
      actor_id: input.actorId ? new Types.ObjectId(input.actorId) : null,
      payload: { ...input.payload },
    });
    return mapTicketActivityDocToEntity(doc);
  }

  async listActivities(ticketId: string): Promise<TicketActivityEntity[]> {
    if (!isValidObjectId(ticketId)) {
      return [];
    }
    const docs = await this.activityModel
      .find({ ticket_id: new Types.ObjectId(ticketId) })
      .sort({ created_at: 1, _id: 1 })
      .exec();
    return docs.map(mapTicketActivityDocToEntity);
  }

  async findRecentTicketsForContact(
    contactId: string,
    actor: AuthenticatedUser,
    limit: number,
  ): Promise<ContactRecentTicketSummary[]> {
    const page = await this.list(actor, {
      contactId,
      sort: '-created_at',
      limit,
    });
    return page.items.map(toRecentSummary);
  }

  async listTicketsForContact(
    contactId: string,
    actor: AuthenticatedUser,
    cursor: string | undefined,
    limit: number,
  ): Promise<ContactTicketsCursorPage> {
    const page = await this.list(actor, {
      contactId,
      cursor,
      sort: '-created_at',
      limit,
    });
    return {
      items: page.items.map(toRecentSummary),
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    };
  }

  async countOpenTicketsForTeam(teamId: string): Promise<number> {
    if (!isValidObjectId(teamId)) {
      return 0;
    }
    return this.ticketModel
      .countDocuments(
        applySoftDeleteFilter({
          team_id: new Types.ObjectId(teamId),
          status: trusted({ $in: [...OPEN_TICKET_STATUSES] }),
        }),
      )
      .exec();
  }

  async reassignOpenTickets(fromTeamId: string, toTeamId: string): Promise<number> {
    if (!isValidObjectId(fromTeamId) || !isValidObjectId(toTeamId)) {
      return 0;
    }
    const res = await this.ticketModel
      .updateMany(
        applySoftDeleteFilter({
          team_id: new Types.ObjectId(fromTeamId),
          status: trusted({ $in: [...OPEN_TICKET_STATUSES] }),
        }),
        {
          $set: { team_id: new Types.ObjectId(toTeamId) },
          $inc: { version: 1 },
        },
      )
      .exec();
    return res.modifiedCount;
  }

  async applyRoutingDecision(
    ticketId: string,
    patch: {
      teamId?: string | null;
      priority?: TicketPriority;
      categoryId?: string | null;
      queuedAt?: Date | null;
    },
  ): Promise<TicketEntity | null> {
    if (!isValidObjectId(ticketId)) {
      return null;
    }
    const $set: Record<string, unknown> = {};
    if (patch.teamId !== undefined) {
      $set.team_id = patch.teamId ? new Types.ObjectId(patch.teamId) : null;
    }
    if (patch.priority !== undefined) {
      $set.priority = patch.priority;
    }
    if (patch.categoryId !== undefined) {
      $set.category_id = patch.categoryId ? new Types.ObjectId(patch.categoryId) : null;
    }
    if (patch.queuedAt !== undefined) {
      $set.queued_at = patch.queuedAt;
    }
    if (Object.keys($set).length === 0) {
      return this.findById(ticketId);
    }

    const updated = await this.ticketModel
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: new Types.ObjectId(ticketId) }),
        { $set, $inc: { version: 1 } },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? mapTicketDocToEntity(updated) : null;
  }

  async applyAutoAssignmentIfUnassigned(
    ticketId: string,
    input: { teamId: string; assigneeId: string; now: Date },
  ): Promise<TicketEntity | null> {
    if (!isValidObjectId(ticketId) || !isValidObjectId(input.assigneeId)) {
      return null;
    }
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      _id: new Types.ObjectId(ticketId),
      assignee_id: null,
      status: trusted({ $in: ['new', 'open'] }),
    });
    const updated = await this.ticketModel
      .findOneAndUpdate(
        filter,
        {
          $set: {
            assignee_id: new Types.ObjectId(input.assigneeId),
            assigned_at: input.now,
            team_id: isValidObjectId(input.teamId) ? new Types.ObjectId(input.teamId) : null,
            queued_at: null,
            status: 'open',
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? mapTicketDocToEntity(updated) : null;
  }

  async findQueuedTicketsForTeam(teamId: string, limit: number): Promise<TicketEntity[]> {
    if (!isValidObjectId(teamId)) {
      return [];
    }
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      team_id: new Types.ObjectId(teamId),
      assignee_id: null,
      queued_at: trusted({ $ne: null }),
      status: trusted({ $in: ['new', 'open'] }),
    });
    const docs = await this.ticketModel
      .find(filter)
      .sort({ queued_at: 1, _id: 1 })
      .limit(limit)
      .exec();
    return docs.map(mapTicketDocToEntity);
  }

  async findAllQueuedTickets(limit: number): Promise<TicketEntity[]> {
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      team_id: trusted({ $ne: null }),
      assignee_id: null,
      queued_at: trusted({ $ne: null }),
      status: trusted({ $in: ['new', 'open'] }),
    });
    const docs = await this.ticketModel
      .find(filter)
      .sort({ queued_at: 1, _id: 1 })
      .limit(limit)
      .exec();
    return docs.map(mapTicketDocToEntity);
  }

  async findActiveTicketsByAssignee(assigneeId: string): Promise<TicketEntity[]> {
    if (!isValidObjectId(assigneeId)) {
      return [];
    }
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      assignee_id: new Types.ObjectId(assigneeId),
      status: trusted({ $in: ['new', 'open'] }),
    });
    const docs = await this.ticketModel.find(filter).sort({ created_at: 1 }).exec();
    return docs.map(mapTicketDocToEntity);
  }

  async unassignToQueueAtomically(
    ticketId: string,
    expectedAssigneeId: string,
    now: Date,
  ): Promise<TicketEntity | null> {
    if (!isValidObjectId(ticketId) || !isValidObjectId(expectedAssigneeId)) {
      return null;
    }
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      _id: new Types.ObjectId(ticketId),
      assignee_id: new Types.ObjectId(expectedAssigneeId),
      status: trusted({ $in: ['new', 'open'] }),
    });
    const updated = await this.ticketModel
      .findOneAndUpdate(
        filter,
        {
          $set: {
            assignee_id: null,
            assigned_at: null,
            queued_at: now,
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? mapTicketDocToEntity(updated) : null;
  }

  async liveSnapshot({ view, page, limit }: LiveBoardQuery): Promise<LiveTicketSnapshot> {
    const filter = {
      active: {},
      queue: { assignee_id: null },
      at_risk: { sla_status: 'at_risk' },
      breached: { sla_status: 'breached' },
    };
    const sort: Record<string, 1 | -1> =
      view === 'queue'
        ? { waiting_since: 1, _id: 1 }
        : view === 'active'
          ? { last_message_at: -1, _id: -1 }
          : { due_at: 1, _id: 1 };
    // Count the entire open workload and page a narrow projection from the same read.
    const [snapshot] = await this.ticketModel
      .aggregate<{
        totals: LiveTicketSnapshot['totals'][];
        loads: { _id: Types.ObjectId; count: number }[];
        tickets: LiveTicketSnapshot['tickets'];
      }>([
        { $match: applySoftDeleteFilter({ status: { $in: [...OPEN_TICKET_STATUSES] } }) },
        {
          $project: {
            code: 1,
            subject: 1,
            channel_type: 1,
            priority: 1,
            status: 1,
            assignee_id: 1,
            version: { $ifNull: ['$version', 0] },
            last_message_at: { $ifNull: ['$last_message_at', '$created_at'] },
            created_at: 1,
            queued_at: { $ifNull: ['$queued_at', null] },
            waiting_since: { $ifNull: ['$queued_at', '$created_at'] },
            sla_status: { $ifNull: ['$sla.status', 'none'] },
            due_at: {
              $cond: [
                '$first_response_at',
                '$sla.resolution_due_at',
                { $ifNull: ['$sla.first_response_due_at', '$sla.resolution_due_at'] },
              ],
            },
          },
        },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  active: { $sum: 1 },
                  queue: { $sum: { $cond: [{ $eq: ['$assignee_id', null] }, 1, 0] } },
                  at_risk: { $sum: { $cond: [{ $eq: ['$sla_status', 'at_risk'] }, 1, 0] } },
                  breached: { $sum: { $cond: [{ $eq: ['$sla_status', 'breached'] }, 1, 0] } },
                },
              },
              { $unset: '_id' },
            ],
            loads: [
              { $match: { assignee_id: { $ne: null } } },
              { $group: { _id: '$assignee_id', count: { $sum: 1 } } },
            ],
            tickets: [
              { $match: filter[view] },
              { $sort: sort },
              { $skip: (page - 1) * limit },
              { $limit: limit },
              {
                $set: {
                  id: { $toString: '$_id' },
                  assignee_id: { $toString: '$assignee_id' },
                  created_at: { $toString: '$created_at' },
                  last_message_at: { $toString: '$last_message_at' },
                  queued_at: { $toString: '$queued_at' },
                  due_at: { $toString: '$due_at' },
                },
              },
              { $unset: ['_id', 'waiting_since'] },
            ],
          },
        },
      ])
      .exec();

    return {
      totals: snapshot?.totals[0] ?? { active: 0, queue: 0, at_risk: 0, breached: 0 },
      tickets: snapshot?.tickets ?? [],
      loads: new Map(snapshot?.loads.map((row) => [row._id.toHexString(), row.count])),
    };
  }

  async countActiveTicketsByAssignee(): Promise<Map<string, number>> {
    const rows = await this.ticketModel
      .aggregate<{ _id: Types.ObjectId; count: number }>([
        {
          $match: applySoftDeleteFilter({
            assignee_id: { $ne: null },
            status: { $in: [...OPEN_TICKET_STATUSES] },
          }),
        },
        { $group: { _id: '$assignee_id', count: { $sum: 1 } } },
      ])
      .exec();
    const map = new Map<string, number>();
    for (const row of rows) {
      if (row._id) {
        map.set(row._id.toHexString(), row.count);
      }
    }
    return map;
  }

  async findTicketsDueForSlaCheck(now: Date, limit: number): Promise<TicketEntity[]> {
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      'sla.next_check_at': trusted({ $lte: now }),
      status: trusted({ $in: ['new', 'open'] }),
    });
    const docs = await this.ticketModel
      .find(filter)
      .sort({ 'sla.next_check_at': 1 })
      .limit(limit)
      .exec();
    return docs.map(mapTicketDocToEntity);
  }

  async updateSlaState(ticketId: string, sla: TicketSlaStateEntity): Promise<TicketEntity | null> {
    if (!isValidObjectId(ticketId)) {
      return null;
    }
    const updated = await this.ticketModel
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: new Types.ObjectId(ticketId) }),
        {
          $set: {
            sla: {
              policy_id:
                sla.policyId && isValidObjectId(sla.policyId)
                  ? new Types.ObjectId(sla.policyId)
                  : null,
              first_response_due_at: sla.firstResponseDueAt,
              resolution_due_at: sla.resolutionDueAt,
              status: sla.status,
              paused_at: sla.pausedAt,
              paused_total_ms: sla.pausedTotalMs,
              next_check_at: sla.nextCheckAt,
            },
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? mapTicketDocToEntity(updated) : null;
  }

  async markTicketMerged(
    sourceId: string,
    targetId: string,
    now: Date,
  ): Promise<TicketEntity | null> {
    if (!isValidObjectId(sourceId) || !isValidObjectId(targetId)) {
      return null;
    }
    const updated = await this.ticketModel
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: new Types.ObjectId(sourceId) }),
        {
          $set: {
            status: 'closed',
            closed_at: now,
            merged_into_ticket_id: new Types.ObjectId(targetId),
            queued_at: null,
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? mapTicketDocToEntity(updated) : null;
  }

  async incrementMessageCountForMerge(
    targetId: string,
    addedMessages: number,
    now: Date,
  ): Promise<TicketEntity | null> {
    if (!isValidObjectId(targetId)) {
      return null;
    }
    const updated = await this.ticketModel
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: new Types.ObjectId(targetId) }),
        {
          $inc: { message_count: Math.max(0, addedMessages), version: 1 },
          $set: { updated_at: now },
        },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? mapTicketDocToEntity(updated) : null;
  }

  async findIdleTickets(cutoff: Date, limit: number): Promise<TicketEntity[]> {
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      status: trusted({ $ne: 'closed' }),
      last_message_at: trusted({ $lte: cutoff }),
    });
    const docs = await this.ticketModel
      .find(filter)
      .sort({ last_message_at: 1 })
      .limit(limit)
      .exec();
    return docs.map(mapTicketDocToEntity);
  }

  async findByCode(code: string): Promise<TicketEntity | null> {
    const normalized = code.trim().toUpperCase();
    if (!normalized) return null;
    const doc = await this.ticketModel.findOne(applySoftDeleteFilter({ code: normalized })).exec();
    return doc ? mapTicketDocToEntity(doc) : null;
  }

  async setCsatResponseId(ticketId: string, csatResponseId: string): Promise<void> {
    if (!isValidObjectId(ticketId) || !isValidObjectId(csatResponseId)) return;
    await this.ticketModel
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(ticketId) }), {
        $set: { csat_response_id: new Types.ObjectId(csatResponseId) },
      })
      .exec();
  }

  async reassignTicketsForMergedContact(
    sourceContactId: string,
    targetContactId: string,
  ): Promise<number> {
    if (!isValidObjectId(sourceContactId) || !isValidObjectId(targetContactId)) {
      return 0;
    }
    const res = await this.ticketModel
      .updateMany(applySoftDeleteFilter({ contact_id: new Types.ObjectId(sourceContactId) }), {
        $set: { contact_id: new Types.ObjectId(targetContactId) },
      })
      .exec();
    return res.modifiedCount;
  }
}
