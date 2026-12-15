import { SetMetadata } from '@nestjs/common';

export const REQUIRES_FEATURE_KEY = 'billing:requires_feature';
export const ENFORCE_LIMIT_KEY = 'billing:enforce_limit';
export const CONSUMES_QUOTA_KEY = 'billing:consumes_quota';

export interface EnforceLimitMetadata {
  featureKey: string;
  delta: number;
}

export interface ConsumesQuotaMetadata {
  bucketKey: string;
  amount: number;
}

/**
 * Requires a boolean feature flag entitlement on the workspace's active subscription.
 * Throws HTTP 402 `feature_not_in_plan` if disabled.
 */
export const RequiresFeature = (featureKey: string) =>
  SetMetadata(REQUIRES_FEATURE_KEY, featureKey);

/**
 * Enforces a gauge limit (e.g. `teams`, `web_chat_channels`, `routing_rules`) before handler execution.
 * Throws HTTP 402 `limit_reached` when `current + delta > limit`.
 */
export const EnforceLimit = (featureKey: string, delta = 1) =>
  SetMetadata(ENFORCE_LIMIT_KEY, { featureKey, delta } satisfies EnforceLimitMetadata);

/**
 * Declares that a route consumes units from a metered quota bucket (e.g. `tickets`, `ai_credits`).
 * Use cases perform idempotent consume/refund with business reference keys.
 */
export const ConsumesQuota = (bucketKey: string, amount = 1) =>
  SetMetadata(CONSUMES_QUOTA_KEY, { bucketKey, amount } satisfies ConsumesQuotaMetadata);
