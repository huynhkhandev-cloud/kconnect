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
