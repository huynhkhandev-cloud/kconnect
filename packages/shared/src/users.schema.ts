import { z } from 'zod';
import {
  supportedLocaleSchema,
  userAvailabilitySchema,
  userRoleSchema,
  userStatusSchema,
} from './enums.constants';
import { isoDateTimeSchema, objectIdSchema, pagePaginationQuerySchema } from './common.schema';

export const createUserRequestSchema = z
  .object({
    email: z.string().trim().email().max(254),
    full_name: z.string().trim().min(1).max(120),
    role: userRoleSchema,
    team_ids: z.array(objectIdSchema).max(50).optional(),
    max_concurrent_tickets: z.number().int().min(0).max(100).optional(),
    locale: supportedLocaleSchema.optional(),
    time_zone: z.string().min(1).max(64).optional(),
  })
  .strict();

export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z
  .object({
    full_name: z.string().trim().min(1).max(120).optional(),
    avatar_url: z.string().url().nullable().optional(),
    role: userRoleSchema.optional(),
    status: userStatusSchema.optional(),
    max_concurrent_tickets: z.number().int().min(0).max(100).optional(),
    skills: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
    languages: z.array(z.string().trim().min(2).max(10)).max(20).optional(),
    locale: supportedLocaleSchema.optional(),
    time_zone: z.string().min(1).max(64).optional(),
  })
  .strict();

export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;

export const updateAvailabilityRequestSchema = z
  .object({
    availability: userAvailabilitySchema,
  })
  .strict();

export type UpdateAvailabilityRequest = z.infer<typeof updateAvailabilityRequestSchema>;

export const listUsersQuerySchema = pagePaginationQuerySchema
  .extend({
    role: userRoleSchema.optional(),
    status: userStatusSchema.optional(),
    availability: userAvailabilitySchema.optional(),
    team_id: objectIdSchema.optional(),
    q: z.string().trim().max(100).optional(),
  })
  .strict();

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

export const userResponseSchema = z
  .object({
    id: objectIdSchema,
    email: z.string().email(),
    full_name: z.string(),
    avatar_url: z.string().nullable(),
    role: userRoleSchema,
    status: userStatusSchema,
    availability: userAvailabilitySchema,
    availability_changed_at: isoDateTimeSchema,
    max_concurrent_tickets: z.number().int().min(0),
    open_ticket_count: z.number().int().min(0),
    skills: z.array(z.string()),
    languages: z.array(z.string()),
    locale: supportedLocaleSchema,
    time_zone: z.string(),
    two_factor_enabled: z.boolean().optional(),
    last_login_at: isoDateTimeSchema.nullable(),
    last_seen_at: isoDateTimeSchema.nullable(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type UserResponse = z.infer<typeof userResponseSchema>;
