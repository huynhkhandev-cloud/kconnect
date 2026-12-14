import { z } from 'zod';
import {
  agentUnavailablePolicySchema,
  assignmentStrategySchema,
  noAgentBehaviorSchema,
  teamMemberRoleSchema,
} from './enums.constants';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

export const createTeamRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).default(''),
    assignment_strategy: assignmentStrategySchema.default('manual'),
    is_sticky_assignment: z.boolean().default(false),
    no_agent_behavior: noAgentBehaviorSchema.default('queue'),
    fallback_team_id: objectIdSchema.nullable().default(null),
    fallback_after_minutes: z.number().int().min(1).max(1440).default(10),
    allow_after_hours_assignment: z.boolean().default(false),
    agent_unavailable_policy: agentUnavailablePolicySchema.default('keep'),
    queue_notify_after_minutes: z.number().int().min(1).max(120).default(5),
    business_hours_id: objectIdSchema.nullable().default(null),
  })
  .strict();

export type CreateTeamRequest = z.infer<typeof createTeamRequestSchema>;

export const updateTeamRequestSchema = createTeamRequestSchema.partial().strict();
export type UpdateTeamRequest = z.infer<typeof updateTeamRequestSchema>;

export const listTeamsQuerySchema = z
  .object({
    scope: z.enum(['mine', 'all']).optional(),
  })
  .strict();

export type ListTeamsQuery = z.infer<typeof listTeamsQuerySchema>;

export const deleteTeamQuerySchema = z
  .object({
    reassign_to_team_id: objectIdSchema.optional(),
  })
  .strict();

export type DeleteTeamQuery = z.infer<typeof deleteTeamQuerySchema>;

export const teamStatsResponseSchema = z
  .object({
    team_id: objectIdSchema,
    member_count: z.number().int().min(0),
    online_agent_count: z.number().int().min(0),
    busy_agent_count: z.number().int().min(0),
    offline_agent_count: z.number().int().min(0),
    total_open_tickets: z.number().int().min(0),
    total_capacity: z.number().int().min(0),
  })
  .strict();

export type TeamStatsResponse = z.infer<typeof teamStatsResponseSchema>;

export const teamMemberInputSchema = z
  .object({
    user_id: objectIdSchema,
    role: teamMemberRoleSchema.default('member'),
  })
  .strict();

export const replaceTeamMembersRequestSchema = z
  .object({
    members: z.array(teamMemberInputSchema).max(500),
  })
  .strict();

export type ReplaceTeamMembersRequest = z.infer<typeof replaceTeamMembersRequestSchema>;

export const addTeamMemberRequestSchema = teamMemberInputSchema;
export type AddTeamMemberRequest = z.infer<typeof addTeamMemberRequestSchema>;

export const teamResponseSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    description: z.string(),
    assignment_strategy: assignmentStrategySchema,
    is_sticky_assignment: z.boolean(),
    no_agent_behavior: noAgentBehaviorSchema,
    fallback_team_id: objectIdSchema.nullable(),
    fallback_after_minutes: z.number().int(),
    allow_after_hours_assignment: z.boolean(),
    agent_unavailable_policy: agentUnavailablePolicySchema,
    queue_notify_after_minutes: z.number().int(),
    business_hours_id: objectIdSchema.nullable(),
    is_active: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type TeamResponse = z.infer<typeof teamResponseSchema>;

export const teamMemberResponseSchema = z
  .object({
    id: objectIdSchema,
    team_id: objectIdSchema,
    user_id: objectIdSchema,
    role: teamMemberRoleSchema,
    created_at: isoDateTimeSchema,
  })
  .strict();

export type TeamMemberResponse = z.infer<typeof teamMemberResponseSchema>;
