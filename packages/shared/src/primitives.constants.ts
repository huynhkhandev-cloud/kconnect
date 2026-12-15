export const USER_ROLES = ['admin', 'manager', 'agent'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const WORKSPACE_ROLES = ['owner', 'admin', 'manager', 'agent'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const WORKSPACE_STATUSES = [
  'active',
  'trialing',
  'past_due',
  'suspended',
  'deleted',
] as const;
export type WorkspaceStatus = (typeof WORKSPACE_STATUSES)[number];

export const WORKSPACE_MEMBER_STATUSES = ['active', 'disabled', 'disabled_by_plan'] as const;
export type WorkspaceMemberStatus = (typeof WORKSPACE_MEMBER_STATUSES)[number];

export const PLATFORM_ROLES = ['super_admin', 'finance', 'support'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const USER_STATUSES = ['invited', 'active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const USER_AVAILABILITIES = ['online', 'busy', 'offline'] as const;
export type UserAvailability = (typeof USER_AVAILABILITIES)[number];

export const SUPPORTED_LOCALES = ['vi', 'en'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const TEAM_MEMBER_ROLES = ['member', 'lead'] as const;
export type TeamMemberRole = (typeof TEAM_MEMBER_ROLES)[number];

export const ASSIGNMENT_STRATEGIES = [
  'manual',
  'round_robin',
  'least_loaded',
  'skill_based',
] as const;
export type AssignmentStrategyKey = (typeof ASSIGNMENT_STRATEGIES)[number];

export const NO_AGENT_BEHAVIORS = ['queue', 'assign_anyway', 'fallback_team'] as const;
export type NoAgentBehavior = (typeof NO_AGENT_BEHAVIORS)[number];

export const AGENT_UNAVAILABLE_POLICIES = ['keep', 'return_to_queue', 'redistribute'] as const;
export type AgentUnavailablePolicy = (typeof AGENT_UNAVAILABLE_POLICIES)[number];

export const CHANNEL_TYPES = ['web_chat', 'contact_form', 'email', 'zalo', 'facebook'] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

export const TICKET_STATUSES = ['new', 'open', 'pending', 'resolved', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export const MESSAGE_SENDER_TYPES = ['contact', 'agent', 'bot', 'system'] as const;
export type MessageSenderType = (typeof MESSAGE_SENDER_TYPES)[number];

export const MESSAGE_TYPES = ['text', 'file', 'note', 'event'] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export const DELIVERY_STATUSES = ['sent', 'delivered', 'read', 'failed'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const SLA_STATUSES = ['none', 'ok', 'at_risk', 'breached', 'met'] as const;
export type SlaStatus = (typeof SLA_STATUSES)[number];

export const ERROR_CODES = [
  'validation_failed',
  'invalid_file_type',
  'file_too_large',
  'too_many_files',
  'unauthenticated',
  'token_expired',
  'invalid_credentials',
  'refresh_token_reused',
  'forbidden',
  'account_disabled',
  'account_locked',
  'origin_not_allowed',
  'identity_verification_failed',
  'not_found',
  'ticket_not_found',
  'contact_not_found',
  'user_not_found',
  'team_not_found',
  'channel_not_found',
  'version_conflict',
  'already_assigned',
  'invalid_status_transition',
  'duplicate_resource',
  'has_open_tickets',
  'payload_too_large',
  'business_rule_violated',
  'rate_limited',
  'tenant_context_missing',
  'workspace_not_found',
  'workspace_suspended',
  'feature_not_in_plan',
  'limit_reached',
  'quota_exceeded',
  'subscription_required',
  'step_up_required',
  'internal_error',
  'service_unavailable',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const PERMISSIONS = [
  'tickets:read',
  'tickets:read_all',
  'tickets:reply',
  'tickets:note',
  'tickets:claim',
  'tickets:assign',
  'tickets:merge',
  'tickets:bulk',
  'contacts:read',
  'contacts:write',
  'contacts:export',
  'contacts:delete',
  'reports:read',
  'reports:read_team',
  'settings:read',
  'settings:write',
  'users:manage',
  'audit:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];
