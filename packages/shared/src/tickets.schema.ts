import { z } from 'zod';
import { safeRecordMapSchema } from './channels.schema';
import { cursorPaginationQuerySchema, isoDateTimeSchema, objectIdSchema } from './common.schema';
import { deviceTypeSchema } from './contacts.schema';
import {
  channelTypeSchema,
  messageSenderTypeSchema,
  slaStatusSchema,
  ticketPrioritySchema,
  ticketStatusSchema,
} from './enums.constants';

export const ticketViewSchema = z.enum(['mine', 'unassigned', 'team', 'all']);
export type TicketView = z.infer<typeof ticketViewSchema>;

export const ticketSortSchema = z.enum([
  'last_message_at',
  '-last_message_at',
  'created_at',
  '-created_at',
  'priority',
  '-priority',
  'sla.first_response_due_at',
  '-sla.first_response_due_at',
]);
export type TicketSort = z.infer<typeof ticketSortSchema>;

export const ticketActivityTypeSchema = z.enum([
  'created',
  'status_changed',
  'priority_changed',
  'assigned',
  'transferred',
  'category_changed',
  'tag_added',
  'tag_removed',
  'sla_at_risk',
  'sla_breached',
  'escalated',
  'merged',
  'rule_applied',
  'reopened',
]);
export type TicketActivityType = z.infer<typeof ticketActivityTypeSchema>;

export const ticketActivityActorTypeSchema = z.enum(['user', 'contact', 'system', 'automation']);
export type TicketActivityActorType = z.infer<typeof ticketActivityActorTypeSchema>;

export const ticketSourceMetaSchema = z
  .object({
    page_url: z.string().nullable(),
    referrer: z.string().nullable(),
    user_agent: z.string().nullable(),
    ip_hash: z.string().nullable(),
    country: z.string().nullable(),
    device_type: deviceTypeSchema,
    language: z.string().nullable(),
  })
  .strict();

export type TicketSourceMetaDto = z.infer<typeof ticketSourceMetaSchema>;

export const ticketSlaStateSchema = z
  .object({
    policy_id: objectIdSchema.nullable(),
    first_response_due_at: isoDateTimeSchema.nullable(),
    resolution_due_at: isoDateTimeSchema.nullable(),
    status: slaStatusSchema,
    paused_at: isoDateTimeSchema.nullable(),
    paused_total_ms: z.number().int().min(0),
    next_check_at: isoDateTimeSchema.nullable(),
  })
  .strict();

export type TicketSlaStateDto = z.infer<typeof ticketSlaStateSchema>;

export const ticketContactSummarySchema = z
  .object({
    id: objectIdSchema,
    name: z.string().nullable(),
    email: z.string().nullable(),
    avatar_url: z.string().nullable(),
  })
  .strict();

export type TicketContactSummary = z.infer<typeof ticketContactSummarySchema>;

export const createTicketRequestSchema = z
  .object({
    contact_id: objectIdSchema,
    channel_id: objectIdSchema,
    subject: z.string().trim().min(1).max(200),
    message: z.string().trim().min(1).max(10_000),
    team_id: objectIdSchema.nullable().optional(),
    assignee_id: objectIdSchema.nullable().optional(),
    priority: ticketPrioritySchema.default('normal'),
    category_id: objectIdSchema.nullable().optional(),
    tag_ids: z.array(objectIdSchema).max(20).optional(),
    custom_fields: safeRecordMapSchema.optional(),
    client_message_id: z.string().trim().min(1).max(128).optional(),
    related_ticket_id: objectIdSchema.nullable().optional(),
  })
  .strict();

export type CreateTicketRequest = z.infer<typeof createTicketRequestSchema>;

export const updateTicketRequestSchema = z
  .object({
    subject: z.string().trim().min(1).max(200).optional(),
    priority: ticketPrioritySchema.optional(),
    category_id: objectIdSchema.nullable().optional(),
    tag_ids: z.array(objectIdSchema).max(20).optional(),
    custom_fields: safeRecordMapSchema.optional(),
    expected_version: z.number().int().min(0).optional(),
  })
  .strict();

export type UpdateTicketRequest = z.infer<typeof updateTicketRequestSchema>;

export const changeTicketStatusRequestSchema = z
  .object({
    status: ticketStatusSchema,
    reason: z.string().trim().max(500).optional(),
    expected_version: z.number().int().min(0).optional(),
  })
  .strict();

export type ChangeTicketStatusRequest = z.infer<typeof changeTicketStatusRequestSchema>;

export const assignTicketRequestSchema = z
  .object({
    assignee_id: objectIdSchema.nullable(),
    expected_version: z.number().int().min(0).optional(),
  })
  .strict();

export type AssignTicketRequest = z.infer<typeof assignTicketRequestSchema>;

export const transferTicketRequestSchema = z
  .object({
    team_id: objectIdSchema.nullable().optional(),
    assignee_id: objectIdSchema.nullable().optional(),
    note: z.string().trim().min(1).max(2000),
    expected_version: z.number().int().min(0).optional(),
  })
  .strict()
  .refine((val) => val.team_id !== undefined || val.assignee_id !== undefined, {
    message: 'at least one of team_id or assignee_id must be provided',
  });

export type TransferTicketRequest = z.infer<typeof transferTicketRequestSchema>;

function makeCommaEnumArraySchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.preprocess((value) => {
    if (typeof value === 'string') {
      const parts = value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      return parts.length > 0 ? parts : undefined;
    }
    return value;
  }, z.array(itemSchema).max(20).optional());
}

const assigneeFilterSchema = z.union([z.literal('me'), z.literal('none'), objectIdSchema]);

export const listTicketsQuerySchema = cursorPaginationQuerySchema
  .extend({
    status: makeCommaEnumArraySchema(ticketStatusSchema),
    priority: makeCommaEnumArraySchema(ticketPrioritySchema),
    assignee_id: assigneeFilterSchema.optional(),
    team_id: objectIdSchema.optional(),
    channel_id: objectIdSchema.optional(),
    category_id: objectIdSchema.optional(),
    tag_ids: makeCommaEnumArraySchema(objectIdSchema),
    contact_id: objectIdSchema.optional(),
    sla_status: makeCommaEnumArraySchema(slaStatusSchema),
    q: z.string().trim().min(1).max(120).optional(),
    created_from: isoDateTimeSchema.optional(),
    created_to: isoDateTimeSchema.optional(),
    view: ticketViewSchema.optional(),
    sort: ticketSortSchema.default('-last_message_at'),
  })
  .strict();

export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;

export const ticketResponseSchema = z
  .object({
    id: objectIdSchema,
    code: z.string(),
    subject: z.string(),
    channel_id: objectIdSchema,
    channel_type: channelTypeSchema,
    contact_id: objectIdSchema,
    contact: ticketContactSummarySchema.nullable(),
    status: ticketStatusSchema,
    priority: ticketPrioritySchema,
    category_id: objectIdSchema.nullable(),
    tag_ids: z.array(objectIdSchema),
    team_id: objectIdSchema.nullable(),
    assignee_id: objectIdSchema.nullable(),
    assigned_at: isoDateTimeSchema.nullable(),
    queued_at: isoDateTimeSchema.nullable(),
    custom_fields: z.record(z.string(), z.unknown()),
    source_meta: ticketSourceMetaSchema,
    last_message_at: isoDateTimeSchema,
    last_message_preview: z.string(),
    last_message_sender_type: messageSenderTypeSchema,
    last_customer_message_at: isoDateTimeSchema.nullable(),
    message_count: z.number().int().min(0),
    unread_agent_count: z.number().int().min(0),
    unread_contact_count: z.number().int().min(0),
    first_response_at: isoDateTimeSchema.nullable(),
    resolved_at: isoDateTimeSchema.nullable(),
    closed_at: isoDateTimeSchema.nullable(),
    sla: ticketSlaStateSchema,
    merged_into_ticket_id: objectIdSchema.nullable(),
    related_ticket_id: objectIdSchema.nullable(),
    version: z.number().int().min(0),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type TicketResponse = z.infer<typeof ticketResponseSchema>;

export const ticketActivityResponseSchema = z
  .object({
    id: objectIdSchema,
    ticket_id: objectIdSchema,
    type: ticketActivityTypeSchema,
    actor_type: ticketActivityActorTypeSchema,
    actor_id: objectIdSchema.nullable(),
    payload: z.record(z.string(), z.unknown()),
    created_at: isoDateTimeSchema,
  })
  .strict();

export type TicketActivityResponse = z.infer<typeof ticketActivityResponseSchema>;

export const ticketCountsResponseSchema = z
  .object({
    mine: z.number().int().min(0),
    unassigned: z.number().int().min(0),
    team: z.number().int().min(0),
    all: z.number().int().min(0),
    by_status: z
      .object({
        new: z.number().int().min(0),
        open: z.number().int().min(0),
        pending: z.number().int().min(0),
        resolved: z.number().int().min(0),
        closed: z.number().int().min(0),
      })
      .strict(),
  })
  .strict();

export type TicketCountsResponse = z.infer<typeof ticketCountsResponseSchema>;

export const BULK_TICKET_ACTIONS = [
  'assign',
  'status',
  'priority',
  'add_tag',
  'remove_tag',
] as const;
export type BulkTicketAction = (typeof BULK_TICKET_ACTIONS)[number];

export const bulkTicketsRequestSchema = z
  .object({
    ticket_ids: z.array(objectIdSchema).min(1).max(100),
    action: z.enum(BULK_TICKET_ACTIONS),
    params: z
      .object({
        assignee_id: objectIdSchema.nullable().optional(),
        status: ticketStatusSchema.optional(),
        priority: ticketPrioritySchema.optional(),
        tag_id: objectIdSchema.optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.action === 'assign' && data.params.assignee_id === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['params', 'assignee_id'],
        message: 'assignee_id (or null) is required for assign action',
      });
    }
    if (data.action === 'status' && !data.params.status) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['params', 'status'],
        message: 'status is required for status action',
      });
    }
    if (data.action === 'priority' && !data.params.priority) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['params', 'priority'],
        message: 'priority is required for priority action',
      });
    }
    if ((data.action === 'add_tag' || data.action === 'remove_tag') && !data.params.tag_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['params', 'tag_id'],
        message: 'tag_id is required for tag actions',
      });
    }
  });

export type BulkTicketsRequest = z.infer<typeof bulkTicketsRequestSchema>;

export const bulkTicketsResponseSchema = z
  .object({
    updated_count: z.number().int().min(0),
    failed: z.array(
      z
        .object({
          ticket_id: objectIdSchema,
          code: z.string(),
          message: z.string(),
        })
        .strict(),
    ),
    idempotency_replayed: z.boolean(),
  })
  .strict();

export type BulkTicketsResponse = z.infer<typeof bulkTicketsResponseSchema>;

export const mergeTicketRequestSchema = z
  .object({
    target_ticket_id: objectIdSchema,
  })
  .strict();

export type MergeTicketRequest = z.infer<typeof mergeTicketRequestSchema>;

export const SAVED_VIEW_SCOPES = ['personal', 'team', 'global'] as const;
export type SavedViewScope = (typeof SAVED_VIEW_SCOPES)[number];

export const savedViewFiltersSchema = z
  .object({
    view: ticketViewSchema.optional(),
    status: z.array(ticketStatusSchema).optional(),
    priority: z.array(ticketPrioritySchema).optional(),
    assignee_id: z.string().trim().max(40).optional(),
    team_id: objectIdSchema.optional(),
    category_id: objectIdSchema.optional(),
    tag_ids: z.array(objectIdSchema).max(20).optional(),
    sla_status: z.array(slaStatusSchema).optional(),
    q: z.string().trim().max(200).optional(),
    sort: ticketSortSchema.optional(),
  })
  .strict();

export type SavedViewFiltersDto = z.infer<typeof savedViewFiltersSchema>;

export const savedViewIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const createSavedViewRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scope: z.enum(SAVED_VIEW_SCOPES).default('personal'),
    team_id: objectIdSchema.nullable().optional(),
    filters: savedViewFiltersSchema,
    position: z.number().int().min(0).max(10_000).default(0),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.scope === 'team' && !data.team_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['team_id'],
        message: 'team_id is required for team-scoped saved views',
      });
    }
  });

export const updateSavedViewRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    filters: savedViewFiltersSchema.optional(),
    position: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();

export const savedViewResponseSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    scope: z.enum(SAVED_VIEW_SCOPES),
    owner_id: objectIdSchema.nullable(),
    team_id: objectIdSchema.nullable(),
    filters: savedViewFiltersSchema,
    position: z.number().int().min(0),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type CreateSavedViewRequest = z.infer<typeof createSavedViewRequestSchema>;
export type UpdateSavedViewRequest = z.infer<typeof updateSavedViewRequestSchema>;
export type SavedViewResponse = z.infer<typeof savedViewResponseSchema>;
