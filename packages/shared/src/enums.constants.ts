import { z } from 'zod';
import {
  AGENT_UNAVAILABLE_POLICIES,
  ASSIGNMENT_STRATEGIES,
  CHANNEL_TYPES,
  DELIVERY_STATUSES,
  ERROR_CODES,
  MESSAGE_SENDER_TYPES,
  MESSAGE_TYPES,
  NO_AGENT_BEHAVIORS,
  PERMISSIONS,
  PLATFORM_ROLES,
  SLA_STATUSES,
  SUPPORTED_LOCALES,
  TEAM_MEMBER_ROLES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  USER_AVAILABILITIES,
  USER_ROLES,
  USER_STATUSES,
  WORKSPACE_MEMBER_STATUSES,
  WORKSPACE_ROLES,
  WORKSPACE_STATUSES,
} from './primitives.constants';

export * from './primitives.constants';

export const userRoleSchema = z.enum(USER_ROLES);
export const userStatusSchema = z.enum(USER_STATUSES);
export const userAvailabilitySchema = z.enum(USER_AVAILABILITIES);
export const supportedLocaleSchema = z.enum(SUPPORTED_LOCALES);
export const teamMemberRoleSchema = z.enum(TEAM_MEMBER_ROLES);
export const assignmentStrategySchema = z.enum(ASSIGNMENT_STRATEGIES);
export const noAgentBehaviorSchema = z.enum(NO_AGENT_BEHAVIORS);
export const agentUnavailablePolicySchema = z.enum(AGENT_UNAVAILABLE_POLICIES);
export const channelTypeSchema = z.enum(CHANNEL_TYPES);
export const ticketStatusSchema = z.enum(TICKET_STATUSES);
export const ticketPrioritySchema = z.enum(TICKET_PRIORITIES);
export const messageSenderTypeSchema = z.enum(MESSAGE_SENDER_TYPES);
export const messageTypeSchema = z.enum(MESSAGE_TYPES);
export const deliveryStatusSchema = z.enum(DELIVERY_STATUSES);
export const slaStatusSchema = z.enum(SLA_STATUSES);
export const errorCodeSchema = z.enum(ERROR_CODES);
export const permissionSchema = z.enum(PERMISSIONS);
export const workspaceRoleSchema = z.enum(WORKSPACE_ROLES);
export const workspaceStatusSchema = z.enum(WORKSPACE_STATUSES);
export const workspaceMemberStatusSchema = z.enum(WORKSPACE_MEMBER_STATUSES);
export const platformRoleSchema = z.enum(PLATFORM_ROLES);
