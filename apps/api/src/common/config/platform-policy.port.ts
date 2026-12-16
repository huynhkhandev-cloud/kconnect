import { planCodeSchema } from '@kconnect/shared';
import { z } from 'zod';

export const PLATFORM_POLICY = Symbol('PLATFORM_POLICY');

export const policySchema = z.strictObject({
  signup_mode: z.enum(['open', 'invite_only', 'closed']),
  feature_signup: z.boolean(),
  feature_sepay_checkout: z.boolean(),
  feature_email_channel: z.boolean(),
  max_free_workspaces_per_user: z.number().int().min(1).max(20),
  reserved_slugs: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9-]{1,64}$/),
    )
    .max(100),
  block_disposable_email: z.boolean(),
  grace_days: z.number().int().min(1).max(60),
  renewal_lead_days: z.number().int().min(1).max(30),
  default_signup_plan: z.literal('free'),
  trial_plan_code: planCodeSchema.nullable(),
  trial_days: z.number().int().min(1).max(365).nullable(),
  vat_mode: z.enum(['inclusive', 'exclusive']),
  vat_rate: z.number().int().min(0).max(100),
  support_email: z.email().nullable(),
  receiving_account_name: z.string().trim().min(1).max(120).nullable(),
  maintenance_mode: z.boolean(),
  maintenance_read_only: z.boolean(),
  maintenance_message: z.string().trim().min(1).max(500),
});

export interface PlatformPolicy extends z.infer<typeof policySchema> {
  version: number;
}

export interface PlatformPolicyPort {
  policy(): Promise<PlatformPolicy>;
}
