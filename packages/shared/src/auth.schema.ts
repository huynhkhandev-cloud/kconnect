import { z } from 'zod';
import {
  permissionSchema,
  platformRoleSchema,
  supportedLocaleSchema,
  userAvailabilitySchema,
  userRoleSchema,
  userStatusSchema,
  workspaceRoleSchema,
} from './enums.constants';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

export const passwordInputSchema = z
  .string()
  .min(10, 'password must be at least 10 characters')
  .max(128, 'password must be at most 128 characters');

export const loginRequestSchema = z
  .object({
    email: z.string().trim().email().max(254),
    password: z.string().min(1).max(128),
    totp_code: z.string().trim().min(6).max(32).optional(),
  })
  .strict();

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const refreshRequestSchema = z
  .object({
    refresh_token: z.string().min(16).max(512),
  })
  .strict();

export type RefreshRequest = z.infer<typeof refreshRequestSchema>;

export const logoutRequestSchema = z
  .object({
    refresh_token: z.string().min(16).max(512).optional(),
  })
  .strict();

export type LogoutRequest = z.infer<typeof logoutRequestSchema>;

export const forgotPasswordRequestSchema = z
  .object({
    email: z.string().trim().email().max(254),
  })
  .strict();

export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;

export const resetPasswordRequestSchema = z
  .object({
    token: z.string().min(16).max(512),
    new_password: passwordInputSchema,
  })
  .strict();

export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const acceptInviteRequestSchema = z
  .object({
    token: z.string().min(16).max(512),
    password: passwordInputSchema,
    full_name: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type AcceptInviteRequest = z.infer<typeof acceptInviteRequestSchema>;

export const authUserSummarySchema = z
  .object({
    id: objectIdSchema,
    email: z.string().email(),
    full_name: z.string(),
    avatar_url: z.string().nullable(),
    role: userRoleSchema,
    status: userStatusSchema,
    availability: userAvailabilitySchema,
    locale: supportedLocaleSchema,
    time_zone: z.string(),
    two_factor_enabled: z.boolean().optional(),
    platform_role: platformRoleSchema.nullable().optional(),
    active_workspace_id: objectIdSchema.nullable().optional(),
    workspace_role: workspaceRoleSchema.optional(),
    email_verified: z.boolean().optional(),
  })
  .strict();

export type AuthUserSummary = z.infer<typeof authUserSummarySchema>;

export const authTokensResponseSchema = z
  .object({
    access_token: z.string(),
    refresh_token: z.string(),
    expires_in: z.number().int().positive(),
    user: authUserSummarySchema,
  })
  .strict();

export type AuthTokensResponse = z.infer<typeof authTokensResponseSchema>;

export const mfaChallengeResponseSchema = z
  .object({
    mfa_required: z.literal(true),
    challenge_token: z.string().min(16),
  })
  .strict();

export type MfaChallengeResponse = z.infer<typeof mfaChallengeResponseSchema>;

export const loginResponseSchema = z.union([authTokensResponseSchema, mfaChallengeResponseSchema]);

export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const twoFactorVerifyRequestSchema = z
  .object({
    code: z.string().trim().min(6).max(32),
  })
  .strict();

export type TwoFactorVerifyRequest = z.infer<typeof twoFactorVerifyRequestSchema>;

export const twoFactorDisableRequestSchema = z
  .object({
    password: z.string().min(1).max(128),
    code: z.string().trim().min(6).max(32),
  })
  .strict();

export type TwoFactorDisableRequest = z.infer<typeof twoFactorDisableRequestSchema>;

export const twoFactorChallengeRequestSchema = z
  .object({
    challenge_token: z.string().min(16).max(1024),
    code: z.string().trim().min(6).max(32),
  })
  .strict();

export type TwoFactorChallengeRequest = z.infer<typeof twoFactorChallengeRequestSchema>;

export const twoFactorSetupResponseSchema = z
  .object({
    secret: z.string(),
    otpauth_uri: z.string(),
  })
  .strict();

export type TwoFactorSetupResponse = z.infer<typeof twoFactorSetupResponseSchema>;

export const twoFactorEnableResponseSchema = z
  .object({
    enabled: z.literal(true),
    recovery_codes: z.array(z.string()),
  })
  .strict();

export type TwoFactorEnableResponse = z.infer<typeof twoFactorEnableResponseSchema>;

export const authMeResponseSchema = z
  .object({
    user: authUserSummarySchema,
    permissions: z.array(permissionSchema),
    team_memberships: z.array(
      z
        .object({
          team_id: objectIdSchema,
          role: z.enum(['member', 'lead']),
        })
        .strict(),
    ),
    last_login_at: isoDateTimeSchema.nullable(),
    two_factor_setup_required: z.boolean().optional(),
  })
  .strict();

export type AuthMeResponse = z.infer<typeof authMeResponseSchema>;
