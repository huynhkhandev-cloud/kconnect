import { z } from 'zod';
import { safeRecordMapSchema } from './channels.schema';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';
import { ticketPrioritySchema, ticketStatusSchema } from './enums.constants';
import { conditionGroupSchema } from './routing.schema';

export const AUTOMATION_TRIGGERS = [
  'ticket.created',
  'ticket.message_received',
  'ticket.status_changed',
  'ticket.priority_changed',
  'ticket.assigned',
  'sla.at_risk',
  'sla.breached',
  'ticket.idle',
] as const;

export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];
export const automationTriggerSchema = z.enum(AUTOMATION_TRIGGERS);

export const AUTOMATION_ACTION_TYPES = [
  'set_field',
  'add_tag',
  'remove_tag',
  'set_team',
  'assign',
  'change_status',
  'add_note',
  'send_canned',
  'notify',
  'escalate',
  'close_ticket',
] as const;

export type AutomationActionType = (typeof AUTOMATION_ACTION_TYPES)[number];
export const automationActionTypeSchema = z.enum(AUTOMATION_ACTION_TYPES);

export const AUTOMATION_ON_ERROR = ['continue', 'stop'] as const;
export type AutomationOnError = (typeof AUTOMATION_ON_ERROR)[number];
export const automationOnErrorSchema = z.enum(AUTOMATION_ON_ERROR);

export const AUTOMATION_RUN_STATUSES = ['success', 'partial', 'failed', 'skipped'] as const;
export type AutomationRunStatus = (typeof AUTOMATION_RUN_STATUSES)[number];
export const automationRunStatusSchema = z.enum(AUTOMATION_RUN_STATUSES);

// Per-action typed parameter schemas (docs/08-routing-sla-automation.md §11)
export const setFieldActionParamsSchema = z
  .object({
    field: z.string().trim().min(1).max(120),
    value: z.unknown(),
  })
  .strict();

export const tagActionParamsSchema = z
  .object({
    tag_id: objectIdSchema,
  })
  .strict();

export const setTeamActionParamsSchema = z
  .object({
    team_id: objectIdSchema,
  })
  .strict();

export const assignActionParamsSchema = z
  .object({
    mode: z.enum(['agent', 'strategy']).default('agent'),
    assignee_id: objectIdSchema.optional(),
  })
  .strict();

export const changeStatusActionParamsSchema = z
  .object({
    status: ticketStatusSchema,
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export const addNoteActionParamsSchema = z
  .object({
    content: z.string().trim().min(1).max(5000),
  })
  .strict();

export const sendCannedActionParamsSchema = z
  .object({
    canned_response_id: objectIdSchema.optional(),
    shortcut: z.string().trim().min(1).max(64).optional(),
    content: z.string().trim().min(1).max(5000).optional(),
  })
  .strict()
  .refine(
    (v) => Boolean(v.canned_response_id || v.shortcut || v.content),
    'send_canned requires canned_response_id, shortcut, or content',
  );

export const notifyActionParamsSchema = z
  .object({
    target: z.enum(['assignee', 'team_leads', 'managers', 'user']),
    user_id: objectIdSchema.optional(),
    team_id: objectIdSchema.optional(),
    template: z.string().trim().max(100).optional(),
    message: z.string().trim().max(500).optional(),
  })
  .strict();

export const closeTicketActionParamsSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export const escalateActionParamsSchema = z
  .object({
    level: z.number().int().min(1).max(5).default(1),
    bump_priority: z.boolean().default(true),
    reassign_strategy: z.boolean().default(false),
    target_team_id: objectIdSchema.optional(),
    notify_targets: z
      .array(z.enum(['assignee', 'team_leads', 'managers', 'followers']))
      .min(1)
      .default(['team_leads', 'managers', 'followers']),
    reason: z.string().trim().min(1).max(500).default('SLA escalation policy triggered'),
  })
  .strict();

export const setFieldPriorityValueSchema = ticketPrioritySchema;

export const automationActionSchema = z
  .object({
    type: automationActionTypeSchema,
    params: safeRecordMapSchema.default({}),
    on_error: automationOnErrorSchema.default('continue'),
  })
  .strict();

export type AutomationActionDto = z.infer<typeof automationActionSchema>;

export const createAutomationRuleRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(500).default(''),
    trigger: automationTriggerSchema,
    conditions: conditionGroupSchema.default({ match: 'all', items: [] }),
    actions: z.array(automationActionSchema).min(1).max(20),
    position: z.number().int().min(0).max(10_000).default(100),
    is_active: z.boolean().default(true),
    idle_minutes: z.number().int().min(1).max(43_200).nullable().optional(),
  })
  .strict();

export type CreateAutomationRuleRequest = z.infer<typeof createAutomationRuleRequestSchema>;

export const updateAutomationRuleRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(500).optional(),
    trigger: automationTriggerSchema.optional(),
    conditions: conditionGroupSchema.optional(),
    actions: z.array(automationActionSchema).min(1).max(20).optional(),
    position: z.number().int().min(0).max(10_000).optional(),
    is_active: z.boolean().optional(),
    idle_minutes: z.number().int().min(1).max(43_200).nullable().optional(),
  })
  .strict();

export type UpdateAutomationRuleRequest = z.infer<typeof updateAutomationRuleRequestSchema>;

export const testAutomationRuleRequestSchema = z
  .object({
    ticket_id: objectIdSchema,
    event: z
      .object({
        from: z.string().trim().max(64).optional(),
        to: z.string().trim().max(64).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type TestAutomationRuleRequest = z.infer<typeof testAutomationRuleRequestSchema>;

export const listAutomationRunsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();

export type ListAutomationRunsQuery = z.infer<typeof listAutomationRunsQuerySchema>;

export const automationRuleResponseSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    description: z.string(),
    trigger: automationTriggerSchema,
    conditions: conditionGroupSchema,
    actions: z.array(automationActionSchema),
    position: z.number().int(),
    is_active: z.boolean(),
    idle_minutes: z.number().int().nullable(),
    run_count: z.number().int().nonnegative(),
    last_run_at: isoDateTimeSchema.nullable(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type AutomationRuleResponse = z.infer<typeof automationRuleResponseSchema>;

export const automationActionResultSchema = z
  .object({
    index: z.number().int().nonnegative(),
    type: automationActionTypeSchema,
    status: z.enum(['ok', 'failed', 'skipped']),
    error: z.string().nullable(),
    output: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();

export type AutomationActionResultDto = z.infer<typeof automationActionResultSchema>;

export const automationRunResponseSchema = z
  .object({
    id: objectIdSchema,
    rule_id: objectIdSchema,
    ticket_id: objectIdSchema,
    trigger: automationTriggerSchema,
    status: automationRunStatusSchema,
    actions_result: z.array(automationActionResultSchema),
    depth: z.number().int().nonnegative(),
    duration_ms: z.number().int().nonnegative(),
    created_at: isoDateTimeSchema,
  })
  .strict();

export type AutomationRunResponse = z.infer<typeof automationRunResponseSchema>;

export const automationTestResponseSchema = z
  .object({
    rule_id: objectIdSchema,
    ticket_id: objectIdSchema,
    matched: z.boolean(),
    planned_actions: z.array(
      z
        .object({
          index: z.number().int().nonnegative(),
          type: automationActionTypeSchema,
          summary: z.string(),
          on_error: automationOnErrorSchema,
        })
        .strict(),
    ),
  })
  .strict();

export type AutomationTestResponse = z.infer<typeof automationTestResponseSchema>;

export const automationTemplateResponseSchema = z
  .object({
    key: z.string(),
    name: z.string(),
    description: z.string(),
    trigger: automationTriggerSchema,
    conditions: conditionGroupSchema,
    actions: z.array(automationActionSchema),
    idle_minutes: z.number().int().nullable(),
  })
  .strict();

export type AutomationTemplateResponse = z.infer<typeof automationTemplateResponseSchema>;
