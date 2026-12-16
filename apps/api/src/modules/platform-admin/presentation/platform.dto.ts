import { policySchema } from '../../../common/config/platform-policy.port';
import {
  paymentTxStatusSchema,
  userStatusSchema,
  invoiceStatusSchema,
  platformRoleSchema,
  planCodeSchema,
  subscriptionStatusSchema,
} from '@kconnect/shared';
import { z } from 'zod';

export const id = z.string().regex(/^[a-f0-9]{24}$/i);
export const reason = z.string().trim().min(10).max(500);
export const reasonBody = z.strictObject({ reason });
export const assignBody = reasonBody.extend({ invoice_id: id });
export const creditBody = reasonBody.extend({ workspace_id: id });
export const roleBody = reasonBody.extend({ platform_role: platformRoleSchema.nullable() });
export const stepUpBody = z.strictObject({
  password: z.string().min(1).max(128),
  code: z.string().regex(/^\d{6}$/),
});
const limit = z.coerce.number().int().positive().max(100).default(100);
const page = z.coerce.number().int().min(1).max(100000).default(1);
export const extendExpiryBody = reasonBody.extend({ days: z.number().int().min(1).max(365) });
export const dunningBody = reasonBody.extend({
  workspace_id: id,
  action: z.enum(['pause', 'resume', 'resend']),
});
export const subscriptionsQuery = z.strictObject({
  page,
  workspace_id: id.optional(),
  status: subscriptionStatusSchema.optional(),
  plan_id: id.optional(),
  limit,
});
export const invoicesQuery = z.strictObject({
  code: z.string().trim().min(1).max(64).optional(),
  page,
  status: invoiceStatusSchema.optional(),
  workspace_id: id.optional(),
  limit,
});
const reference = z.string().trim().min(1).max(120);
export const manualBody = reasonBody.extend({ reference });
export const noteBody = reasonBody.extend({ amount: z.number().int().positive() });
export const refundBody = noteBody.extend({ reference });
export const usersQuery = z.strictObject({
  q: z.string().trim().min(1).max(254).optional(),
  status: userStatusSchema.optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit,
});
export const txQuery = z.strictObject({
  page,
  date: z.iso.date().optional(),
  amount: z.coerce.number().int().nonnegative().optional(),
  status: paymentTxStatusSchema.optional(),
  workspace_id: id.optional(),
  code: z.string().trim().max(64).optional(),
  limit,
});
export const searchQuery = z.strictObject({ q: z.string().trim().min(2).max(254) });
export const reportQuery = z.strictObject({ date: z.iso.date().optional() });
export const auditQuery = z.strictObject({
  cursor: z
    .string()
    .max(120)
    .refine((value) => {
      const [time, id, ...rest] = value.split('|');
      return (
        !rest.length &&
        z.iso.datetime().safeParse(time).success &&
        !!id &&
        /^[a-zA-Z0-9-]{1,80}$/.test(id)
      );
    }, 'Invalid audit cursor')
    .optional(),
  actor_user_id: id.optional(),
  workspace_id: id.optional(),
  action: z.string().max(128).optional(),
  limit,
});

const version = z.number().int().nonnegative();
export const settingsBody = reasonBody.extend({
  version,
  changes: policySchema
    .partial()
    .refine((values) => Object.keys(values).length > 0, 'At least one setting is required'),
});
export const announcementBody = reasonBody.extend({
  message: z.string().trim().min(1).max(1000),
  plan_codes: z.array(planCodeSchema).max(100).default([]),
  statuses: z.array(subscriptionStatusSchema).max(4).default([]),
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: z.iso.datetime({ offset: true }),
});
export const announcementUpdate = announcementBody.extend({ version });
export const announcementDelete = reasonBody.extend({ version });
