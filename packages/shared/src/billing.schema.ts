import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

export const FEATURE_TYPES = ['flag', 'gauge', 'size', 'meter', 'enum', 'set'] as const;
export type FeatureType = (typeof FEATURE_TYPES)[number];
export const featureTypeSchema = z.enum(FEATURE_TYPES);

export const PLAN_STATUSES = ['draft', 'active', 'archived'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];
export const planStatusSchema = z.enum(PLAN_STATUSES);

export const PLAN_VISIBILITIES = ['public', 'private'] as const;
export type PlanVisibility = (typeof PLAN_VISIBILITIES)[number];
export const planVisibilitySchema = z.enum(PLAN_VISIBILITIES);

export const BILLING_INTERVALS = ['month', 'year'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];
export const billingIntervalSchema = z.enum(BILLING_INTERVALS);

export const SUBSCRIPTION_STATUSES = ['active', 'trialing', 'past_due', 'suspended'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const subscriptionStatusSchema = z.enum(SUBSCRIPTION_STATUSES);

export const BUCKET_SOURCES = ['plan', 'addon', 'grant'] as const;
export type BucketSource = (typeof BUCKET_SOURCES)[number];
export const bucketSourceSchema = z.enum(BUCKET_SOURCES);

export const OVERAGE_POLICIES = ['block', 'allow_and_flag'] as const;
export type OveragePolicy = (typeof OVERAGE_POLICIES)[number];
export const overagePolicySchema = z.enum(OVERAGE_POLICIES);

export const INVOICE_KINDS = ['subscription', 'upgrade', 'addon', 'credit_note'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];
export const invoiceKindSchema = z.enum(INVOICE_KINDS);

export const INVOICE_STATUSES = ['open', 'paid', 'expired', 'void', 'refunded'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const invoiceStatusSchema = z.enum(INVOICE_STATUSES);

export const PAYMENT_METHODS = ['sepay_bank_transfer', 'manual', 'credit'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);

export const PAYMENT_DIRECTIONS = ['in', 'out'] as const;
export type PaymentDirection = (typeof PAYMENT_DIRECTIONS)[number];
export const paymentDirectionSchema = z.enum(PAYMENT_DIRECTIONS);

export const PAYMENT_TX_SOURCES = ['webhook', 'poller', 'manual_import'] as const;
export type PaymentTxSource = (typeof PAYMENT_TX_SOURCES)[number];
export const paymentTxSourceSchema = z.enum(PAYMENT_TX_SOURCES);

export const PAYMENT_TX_STATUSES = [
  'received',
  'matched',
  'partially_matched',
  'unmatched',
  'ignored',
  'duplicate',
  'error',
] as const;
export type PaymentTxStatus = (typeof PAYMENT_TX_STATUSES)[number];
export const paymentTxStatusSchema = z.enum(PAYMENT_TX_STATUSES);

export const SUBSCRIPTION_EVENT_TYPES = [
  'activated',
  'trial_started',
  'renewed',
  'upgraded',
  'downgrade_scheduled',
  'downgraded_to_free',
  'payment_failed',
  'past_due',
  'suspended',
  'reactivated',
  'cancel_scheduled',
  'cancelled',
  'override_set',
  'override_cleared',
  'bucket_granted',
  'plan_migrated',
] as const;
export type SubscriptionEventType = (typeof SUBSCRIPTION_EVENT_TYPES)[number];
export const subscriptionEventTypeSchema = z.enum(SUBSCRIPTION_EVENT_TYPES);

/** All money values are integer VND (đồng), non-negative. */
export const vndAmountSchema = z.number().int().min(0);

export const featureKeySchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[a-z][a-z0-9_]*$/, 'must be lowercase snake_case');

export const planCodeSchema = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[a-z][a-z0-9_-]*$/, 'must be lowercase slug');

export const entitlementValueSchema = z.union([
  z.boolean(),
  z.number().int().min(-1),
  z.string().min(1).max(64),
  z.array(z.string().min(1).max(64)).max(32),
]);
export type EntitlementValue = z.infer<typeof entitlementValueSchema>;

export const featureDtoSchema = z
  .object({
    id: objectIdSchema,
    key: featureKeySchema,
    type: featureTypeSchema,
    unit: z.string().nullable(),
    description: z.string(),
    default_value: entitlementValueSchema,
    allowed_values: z.array(z.string()).nullable(),
    bucket_key: z.string().nullable(),
    overage_policy: overagePolicySchema,
    is_public: z.boolean(),
    sort: z.number().int(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
    version: z.number().int().min(1),
  })
  .strict();
export type FeatureDto = z.infer<typeof featureDtoSchema>;

export const planPriceDtoSchema = z
  .object({
    id: objectIdSchema,
    plan_id: objectIdSchema,
    interval: billingIntervalSchema,
    currency: z.literal('VND'),
    amount: vndAmountSchema,
    is_active: z.boolean(),
    created_at: isoDateTimeSchema,
  })
  .strict();
export type PlanPriceDto = z.infer<typeof planPriceDtoSchema>;

export const planDtoSchema = z
  .object({
    id: objectIdSchema,
    code: planCodeSchema,
    name: z.string(),
    description: z.string(),
    status: planStatusSchema,
    visibility: planVisibilitySchema,
    trial_days: z.number().int().min(0),
    is_default_plan: z.boolean(),
    sort: z.number().int(),
    entitlements: z.record(z.string(), entitlementValueSchema),
    prices: z.array(planPriceDtoSchema).optional(),
    version: z.number().int().min(1),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();
export type PlanDto = z.infer<typeof planDtoSchema>;

export const addOnPackDtoSchema = z
  .object({
    id: objectIdSchema,
    code: planCodeSchema,
    name: z.string(),
    description: z.string(),
    bucket_key: z.string(),
    quantity: z.number().int().min(1),
    price_amount: vndAmountSchema,
    currency: z.literal('VND'),
    validity_days: z.number().int().min(1),
    is_active: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();
export type AddOnPackDto = z.infer<typeof addOnPackDtoSchema>;

export const publicPlansResponseSchema = z
  .object({
    plans: z.array(planDtoSchema),
    features: z.array(featureDtoSchema),
    add_on_packs: z.array(addOnPackDtoSchema),
  })
  .strict();
export type PublicPlansResponse = z.infer<typeof publicPlansResponseSchema>;

export const gaugeUsageDtoSchema = z
  .object({
    feature: z.string(),
    unit: z.string().nullable(),
    current: z.number().min(0),
    limit: z.number().int().min(-1),
    unlimited: z.boolean(),
    percent: z.number().min(0).nullable(),
  })
  .strict();
export type GaugeUsageDto = z.infer<typeof gaugeUsageDtoSchema>;

export const bucketSnapshotDtoSchema = z
  .object({
    id: objectIdSchema,
    source: bucketSourceSchema,
    granted: z.number().int().min(0),
    used: z.number().int().min(0),
    remaining: z.number().int().min(0),
    period_start: isoDateTimeSchema.nullable(),
    period_end: isoDateTimeSchema.nullable(),
    expires_at: isoDateTimeSchema.nullable(),
  })
  .strict();
export type BucketSnapshotDto = z.infer<typeof bucketSnapshotDtoSchema>;

export const meterUsageDtoSchema = z
  .object({
    feature: z.string(),
    bucket_key: z.string(),
    unit: z.string().nullable(),
    overage_policy: overagePolicySchema,
    granted: z.number().int().min(-1),
    used: z.number().int().min(0),
    remaining: z.number().int().min(-1),
    unlimited: z.boolean(),
    percent: z.number().min(0).nullable(),
    resets_at: isoDateTimeSchema.nullable(),
    buckets: z.array(bucketSnapshotDtoSchema),
  })
  .strict();
export type MeterUsageDto = z.infer<typeof meterUsageDtoSchema>;

export const usageSummaryResponseSchema = z
  .object({
    workspace_id: objectIdSchema,
    plan_id: objectIdSchema.nullable(),
    plan_code: z.string(),
    plan_name: z.string(),
    plan_version: z.number().int().min(1),
    subscription_status: subscriptionStatusSchema,
    is_restricted: z.boolean(),
    current_period_start: isoDateTimeSchema.nullable(),
    current_period_end: isoDateTimeSchema.nullable(),
    gauges: z.array(gaugeUsageDtoSchema),
    meters: z.array(meterUsageDtoSchema),
    entitlements: z.record(z.string(), entitlementValueSchema),
  })
  .strict();
export type UsageSummaryResponse = z.infer<typeof usageSummaryResponseSchema>;

export const invoiceLineItemSchema = z
  .object({
    description: z.string().min(1).max(240),
    quantity: z.number().int().min(1),
    unit_amount: z.number().int(),
    amount: z.number().int(),
    ref_type: z.string().nullable().optional(),
    ref_id: z.string().nullable().optional(),
  })
  .strict();
export type InvoiceLineItem = z.infer<typeof invoiceLineItemSchema>;

export const checkoutRequestSchema = z
  .object({
    plan_code: planCodeSchema,
    interval: billingIntervalSchema.default('month'),
  })
  .strict();
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;

export const scheduleDowngradeRequestSchema = z
  .object({
    plan_code: planCodeSchema,
    interval: billingIntervalSchema.default('month'),
  })
  .strict();
export type ScheduleDowngradeRequest = z.infer<typeof scheduleDowngradeRequestSchema>;

export const purchaseAddOnRequestSchema = z
  .object({
    add_on_code: planCodeSchema,
    quantity: z.number().int().min(1).max(20).default(1),
  })
  .strict();
export type PurchaseAddOnRequest = z.infer<typeof purchaseAddOnRequestSchema>;

export const startTrialRequestSchema = z
  .object({
    plan_code: planCodeSchema,
  })
  .strict();
export type StartTrialRequest = z.infer<typeof startTrialRequestSchema>;

export const sepayWebhookPayloadSchema = z
  .object({
    id: z.coerce.number().int().positive(),
    gateway: z.string().trim().min(1).max(80),
    transactionDate: z.string().trim().min(1).max(64),
    accountNumber: z.string().trim().min(1).max(64),
    code: z.string().trim().max(64).nullable().optional(),
    content: z.string().max(1000).default(''),
    transferType: z.enum(['in', 'out']),
    transferAmount: z.number().int().positive(),
    accumulated: z.number().int().optional(),
    subAccount: z.string().max(64).nullable().optional(),
    referenceCode: z.string().max(128).nullable().optional(),
    description: z.string().max(1000).optional(),
  })
  .passthrough();
export type SepayWebhookPayload = z.infer<typeof sepayWebhookPayloadSchema>;
