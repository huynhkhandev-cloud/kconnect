import { z } from 'zod';
import { safeRecordMapSchema } from './channels.schema';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';
import { channelTypeSchema, ticketPrioritySchema, ticketStatusSchema } from './enums.constants';

export const CONDITION_MATCH_MODES = ['all', 'any'] as const;
export type ConditionMatchMode = (typeof CONDITION_MATCH_MODES)[number];

export const CONDITION_OPERATORS = [
  'eq',
  'neq',
  'in',
  'not_in',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'matches',
  'gt',
  'gte',
  'lt',
  'lte',
  'exists',
  'is_true',
  'is_false',
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

export const CONDITION_REGEX_MAX_LENGTH = 200;

export const conditionItemSchema = z
  .object({
    field: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-z][a-z0-9_]*(\.[a-zA-Z0-9_]+)+$/, 'field must be a valid dotted path'),
    operator: z.enum(CONDITION_OPERATORS),
    value: z.unknown().optional(),
  })
  .strict();

export type ConditionItemDto = z.infer<typeof conditionItemSchema>;

export const conditionGroupSchema = z
  .object({
    match: z.enum(CONDITION_MATCH_MODES).default('all'),
    items: z.array(conditionItemSchema).max(50).default([]),
  })
  .strict();

export type ConditionGroupDto = z.infer<typeof conditionGroupSchema>;

export const routingTargetSchema = z
  .object({
    team_id: objectIdSchema.nullable().optional(),
    assignee_id: objectIdSchema.nullable().optional(),
    priority: ticketPrioritySchema.optional(),
    category_id: objectIdSchema.nullable().optional(),
    required_skills: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
  })
  .strict()
  .refine(
    (t) =>
      t.team_id !== undefined ||
      t.assignee_id !== undefined ||
      t.priority !== undefined ||
      t.category_id !== undefined ||
      (t.required_skills !== undefined && t.required_skills.length > 0),
    {
      message:
        'target must specify at least one of team_id, assignee_id, priority, category_id, or required_skills',
    },
  );

export type RoutingTargetDto = z.infer<typeof routingTargetSchema>;

export const routingRuleIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const createRoutingRuleRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    position: z.number().int().min(0).max(10_000).default(0),
    is_active: z.boolean().default(true),
    conditions: conditionGroupSchema,
    target: routingTargetSchema,
    stop_on_match: z.boolean().default(true),
  })
  .strict();

export const updateRoutingRuleRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    position: z.number().int().min(0).max(10_000).optional(),
    is_active: z.boolean().optional(),
    conditions: conditionGroupSchema.optional(),
    target: routingTargetSchema.optional(),
    stop_on_match: z.boolean().optional(),
  })
  .strict();

export const reorderRoutingRulesRequestSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            id: objectIdSchema,
            position: z.number().int().min(0).max(10_000),
          })
          .strict(),
      )
      .min(1)
      .max(500),
  })
  .strict();

export const routingRuleResponseSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    position: z.number().int().min(0),
    is_active: z.boolean(),
    conditions: conditionGroupSchema,
    target: z
      .object({
        team_id: objectIdSchema.nullable(),
        assignee_id: objectIdSchema.nullable(),
        priority: ticketPrioritySchema.nullable(),
        category_id: objectIdSchema.nullable(),
        required_skills: z.array(z.string()).optional(),
      })
      .strict(),
    stop_on_match: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export const simulateRoutingRequestSchema = z
  .object({
    explicit_team_id: objectIdSchema.nullable().optional(),
    channel_id: objectIdSchema.optional(),
    channel_type: channelTypeSchema.optional(),
    ticket: z
      .object({
        priority: ticketPrioritySchema.optional(),
        category_id: objectIdSchema.nullable().optional(),
        tag_ids: z.array(objectIdSchema).max(20).optional(),
        subject: z.string().max(300).optional(),
        status: ticketStatusSchema.optional(),
        custom_fields: safeRecordMapSchema.optional(),
        language: z.string().max(16).nullable().optional(),
      })
      .strict()
      .optional(),
    message: z
      .object({
        content: z.string().max(10_000).optional(),
        has_attachments: z.boolean().optional(),
      })
      .strict()
      .optional(),
    source: z
      .object({
        page_url: z.string().max(2048).nullable().optional(),
        referrer: z.string().max(2048).nullable().optional(),
        country: z.string().max(8).nullable().optional(),
        device_type: z.string().max(32).nullable().optional(),
      })
      .strict()
      .optional(),
    contact: z
      .object({
        id: objectIdSchema.optional(),
        email: z.string().max(320).nullable().optional(),
        is_identity_verified: z.boolean().optional(),
        tag_ids: z.array(objectIdSchema).max(50).optional(),
        custom_fields: safeRecordMapSchema.optional(),
        ticket_count: z.number().int().min(0).optional(),
        last_agent_id: objectIdSchema.nullable().optional(),
      })
      .strict()
      .optional(),
    time: z
      .object({
        is_within_business_hours: z.boolean().optional(),
        weekday: z.number().int().min(0).max(6).optional(),
        hour: z.number().int().min(0).max(23).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const ROUTING_SELECTION_SOURCES = [
  'explicit',
  'routing_rule',
  'category_default',
  'channel_default',
  'global_default',
  'none',
] as const;
export type RoutingSelectionSource = (typeof ROUTING_SELECTION_SOURCES)[number];

export const simulateRoutingResponseSchema = z
  .object({
    matched_rules: z.array(
      z
        .object({
          rule_id: objectIdSchema,
          rule_name: z.string(),
          stop_on_match: z.boolean(),
        })
        .strict(),
    ),
    winning_rule_id: objectIdSchema.nullable(),
    selected_team_id: objectIdSchema.nullable(),
    selection_source: z.enum(ROUTING_SELECTION_SOURCES),
    suggested_priority: ticketPrioritySchema.nullable(),
    suggested_category_id: objectIdSchema.nullable(),
    suggested_assignee_id: objectIdSchema.nullable(),
    assignment_strategy: z.string().nullable(),
    assignment_reason: z.string(),
    candidate_agent_ids: z.array(objectIdSchema),
  })
  .strict();

export type CreateRoutingRuleRequest = z.infer<typeof createRoutingRuleRequestSchema>;
export type UpdateRoutingRuleRequest = z.infer<typeof updateRoutingRuleRequestSchema>;
export type ReorderRoutingRulesRequest = z.infer<typeof reorderRoutingRulesRequestSchema>;
export type RoutingRuleResponse = z.infer<typeof routingRuleResponseSchema>;
export type SimulateRoutingRequest = z.infer<typeof simulateRoutingRequestSchema>;
export type SimulateRoutingResponse = z.infer<typeof simulateRoutingResponseSchema>;
