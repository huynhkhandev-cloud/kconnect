import { z } from 'zod';
import {
  permissionSchema,
  supportedLocaleSchema,
  userAvailabilitySchema,
  userRoleSchema,
  userStatusSchema,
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
  })
  .strict();

export type AuthMeResponse = z.infer<typeof authMeResponseSchema>;
