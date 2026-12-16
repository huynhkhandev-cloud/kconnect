import { z } from 'zod';
import {
  featureDtoSchema,
  planDtoSchema,
  planPriceDtoSchema,
  addOnPackDtoSchema,
  featureKeySchema,
  entitlementValueSchema,
} from '@kconnect/shared';
import { reason, reasonBody } from './platform.dto';

const name = z.string().trim().min(1).max(120);
const description = z.string().trim().min(1).max(2000);
export const featureBody = featureDtoSchema
  .omit({ id: true, version: true, created_at: true, updated_at: true })
  .extend({
    reason,
    description,
    unit: z.string().trim().max(60).nullable(),
    bucket_key: featureKeySchema.nullable(),
    allowed_values: z.array(z.string().trim().min(1).max(64)).max(100).nullable(),
  });

const fields = planDtoSchema.pick({ visibility: true, sort: true }).extend({
  name,
  description,
  trial_days: z.number().int().min(0).max(365),
  entitlements: z.record(featureKeySchema, entitlementValueSchema),
});
export const planCreate = fields.extend({
  code: planDtoSchema.shape.code,
  reason,
  description,
  visibility: fields.shape.visibility.default('private'),
  trial_days: fields.shape.trial_days.default(0),
  sort: fields.shape.sort.default(0),
  entitlements: fields.shape.entitlements.default({}),
});
export const planUpdate = fields
  .partial()
  .extend({ reason })
  .refine((input) => Object.keys(input).length > 1, 'Specify at least one field to update');
export const priceBody = planPriceDtoSchema
  .pick({ interval: true, amount: true })
  .extend({ reason });
export const migrateBody = reasonBody.extend({
  dry_run: z.boolean().default(true),
  preview_hash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
export const packBody = addOnPackDtoSchema
  .omit({ id: true, created_at: true, updated_at: true, currency: true })
  .extend({
    name,
    description,
    bucket_key: featureKeySchema,
    reason,
  });
