import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';
import {
  supportedLocaleSchema,
  userAvailabilitySchema,
  workspaceMemberStatusSchema,
  workspaceRoleSchema,
  workspaceStatusSchema,
} from './enums.constants';

export const RESERVED_WORKSPACE_SLUGS = [
  'admin',
  'api',
  'app',
  'auth',
  'billing',
  'cdn',
  'console',
  'dashboard',
  'docs',
  'help',
  'internal',
  'kconnect',
  'login',
  'mail',
  'ops',
  'platform',
  'pricing',
  'public',
  'root',
  'settings',
  'signup',
  'staging',
  'status',
  'support',
  'system',
  'webhooks',
  'widget',
  'www',
] as const;

export const workspaceSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/,
    'slug must be 3-40 lowercase letters, numbers, or hyphens',
  )
  .refine((slug) => !slug.includes('--'), 'slug must not contain consecutive hyphens')
  .refine(
    (slug) => !(RESERVED_WORKSPACE_SLUGS as readonly string[]).includes(slug),
    'slug is reserved',
  );

export const workspaceBillingProfileSchema = z
  .object({
    company_name: z.string().trim().max(200).nullable().optional(),
    tax_code: z.string().trim().max(64).nullable().optional(),
    address: z.string().trim().max(400).nullable().optional(),
    invoice_email: z.string().trim().email().max(254).nullable().optional(),
  })
  .strict();

export type WorkspaceBillingProfile = z.infer<typeof workspaceBillingProfileSchema>;

export const workspaceDtoSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    slug: z.string(),
    status: workspaceStatusSchema,
    owner_user_id: objectIdSchema,
    plan_id: objectIdSchema.nullable(),
    subscription_id: objectIdSchema.nullable(),
    locale: supportedLocaleSchema,
    time_zone: z.string(),
    billing_profile: workspaceBillingProfileSchema,
    storage_prefix: z.string(),
    credit_balance: z.number().int().min(0),
    suspended_reason: z.string().nullable(),
    suspended_at: isoDateTimeSchema.nullable(),
    deleted_at: isoDateTimeSchema.nullable(),
    purge_after: isoDateTimeSchema.nullable(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
    version: z.number().int(),
  })
  .strict();

export type WorkspaceDto = z.infer<typeof workspaceDtoSchema>;

export const updateWorkspaceRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    locale: supportedLocaleSchema.optional(),
    time_zone: z.string().trim().min(1).max(64).optional(),
    billing_profile: workspaceBillingProfileSchema.optional(),
  })
  .strict();

export type UpdateWorkspaceRequest = z.infer<typeof updateWorkspaceRequestSchema>;

export const workspaceMembershipSummarySchema = z
  .object({
    member_id: objectIdSchema,
    workspace_id: objectIdSchema,
    workspace_name: z.string(),
    workspace_slug: z.string(),
    workspace_status: workspaceStatusSchema,
    role: workspaceRoleSchema,
    status: workspaceMemberStatusSchema,
    availability: userAvailabilitySchema,
  })
  .strict();

export type WorkspaceMembershipSummary = z.infer<typeof workspaceMembershipSummarySchema>;

export const workspaceMemberDtoSchema = z
  .object({
    id: objectIdSchema,
    workspace_id: objectIdSchema,
    user_id: objectIdSchema,
    email: z.string().email().optional(),
    full_name: z.string().optional(),
    role: workspaceRoleSchema,
    status: workspaceMemberStatusSchema,
    availability: userAvailabilitySchema,
    max_concurrent_tickets: z.number().int().min(0),
    open_ticket_count: z.number().int().min(0),
    skills: z.array(z.string()),
    languages: z.array(z.string()),
    last_assigned_at: isoDateTimeSchema.nullable(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type WorkspaceMemberDto = z.infer<typeof workspaceMemberDtoSchema>;

export const updateWorkspaceMemberRequestSchema = z
  .object({
    role: z.enum(['admin', 'manager', 'agent']).optional(),
    status: z.enum(['active', 'disabled']).optional(),
    availability: userAvailabilitySchema.optional(),
    max_concurrent_tickets: z.number().int().min(0).max(200).optional(),
    skills: z.array(z.string().trim().min(1).max(50)).max(30).optional(),
    languages: z.array(z.string().trim().min(2).max(16)).max(15).optional(),
  })
  .strict();

export type UpdateWorkspaceMemberRequest = z.infer<typeof updateWorkspaceMemberRequestSchema>;

export const createWorkspaceInvitationRequestSchema = z
  .object({
    email: z.string().trim().email().max(254),
    role: z.enum(['admin', 'manager', 'agent']).default('agent'),
  })
  .strict();

export type CreateWorkspaceInvitationRequest = z.infer<
  typeof createWorkspaceInvitationRequestSchema
>;

export const acceptWorkspaceInvitationRequestSchema = z
  .object({
    token: z.string().min(16).max(512),
    full_name: z.string().trim().min(1).max(120).optional(),
    password: z.string().min(10).max(128).optional(),
  })
  .strict();

export type AcceptWorkspaceInvitationRequest = z.infer<
  typeof acceptWorkspaceInvitationRequestSchema
>;

export const workspaceInvitationDtoSchema = z
  .object({
    id: objectIdSchema,
    workspace_id: objectIdSchema,
    email: z.string().email(),
    role: workspaceRoleSchema,
    invited_by: objectIdSchema,
    expires_at: isoDateTimeSchema,
    accepted_at: isoDateTimeSchema.nullable(),
    created_at: isoDateTimeSchema,
  })
  .strict();

export type WorkspaceInvitationDto = z.infer<typeof workspaceInvitationDtoSchema>;

export const transferOwnershipRequestSchema = z
  .object({
    target_user_id: objectIdSchema,
  })
  .strict();

export type TransferOwnershipRequest = z.infer<typeof transferOwnershipRequestSchema>;

export const switchWorkspaceRequestSchema = z
  .object({
    workspace_id: objectIdSchema,
  })
  .strict();

export type SwitchWorkspaceRequest = z.infer<typeof switchWorkspaceRequestSchema>;

export const signupRequestSchema = z
  .object({
    email: z.string().trim().email().max(254),
    password: z.string().min(10).max(128),
    full_name: z.string().trim().min(2).max(120),
    workspace_name: z.string().trim().min(2).max(120),
    workspace_slug: workspaceSlugSchema.optional(),
    locale: supportedLocaleSchema.default('vi'),
    time_zone: z.string().trim().min(1).max(64).default('Asia/Ho_Chi_Minh'),
    /** Anti-abuse honeypot field: must remain empty for legitimate users. */
    website: z.string().max(200).optional(),
  })
  .strict();

export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const slugAvailabilityResponseSchema = z
  .object({
    slug: z.string(),
    available: z.boolean(),
    reason: z.enum(['invalid', 'reserved', 'taken']).optional(),
  })
  .strict();

export type SlugAvailabilityResponse = z.infer<typeof slugAvailabilityResponseSchema>;

export const onboardingStatusResponseSchema = z
  .object({
    email_verified: z.boolean(),
    has_channel: z.boolean(),
    has_teammate: z.boolean(),
    has_canned_reply: z.boolean(),
    completed_steps: z.number().int().min(0),
    total_steps: z.number().int().positive(),
    default_channel_id: objectIdSchema.nullable(),
  })
  .strict();

export type OnboardingStatusResponse = z.infer<typeof onboardingStatusResponseSchema>;

export const verifyEmailRequestSchema = z
  .object({
    token: z.string().min(16).max(512),
  })
  .strict();

export type VerifyEmailRequest = z.infer<typeof verifyEmailRequestSchema>;
