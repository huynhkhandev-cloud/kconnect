import { z } from 'zod';
import {
  billingIntervalSchema,
  entitlementValueSchema,
  featureKeySchema,
  planCodeSchema,
  workspaceStatusSchema,
} from '@kconnect/shared';
import { id, reasonBody } from './platform.dto';

export const workspacesQuery = z.strictObject({
  q: z.string().trim().min(1).max(254).optional(),
  plan_code: planCodeSchema.optional(),
  status: workspaceStatusSchema.optional(),
  page: z.coerce.number().int().positive().max(100000).default(1),
  limit: z.coerce.number().int().positive().max(100).default(25),
});
export const destructiveBody = reasonBody.extend({ confirm_slug: z.string().min(1).max(40) });
export const ownerBody = destructiveBody.extend({ target_user_id: id });
export const trialBody = reasonBody.extend({ days: z.number().int().positive().max(365) });
export const changePlanBody = reasonBody.extend({
  plan_code: planCodeSchema,
  interval: billingIntervalSchema.default('month'),
  invoice: z.boolean(),
});
const expiry = z.iso.datetime({ offset: true });
export const grantBody = reasonBody.extend({
  bucket_key: featureKeySchema,
  amount: z.number().int().positive(),
  expires_at: expiry,
});
export const overridesBody = reasonBody.extend({
  values: z.record(featureKeySchema, entitlementValueSchema),
  expires_at: expiry.nullable().optional(),
});
