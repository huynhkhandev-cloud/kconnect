import type { EntitlementValue, SubscriptionStatus, UsageSummaryResponse } from '@kconnect/shared';

export const ENTITLEMENT_SERVICE = Symbol('ENTITLEMENT_SERVICE');

export interface ResolvedEntitlements {
  workspaceId: string;
  planId: string | null;
  planCode: string;
  planName: string;
  planVersion: number;
  subscriptionStatus: SubscriptionStatus;
  isRestricted: boolean;
  enforced: boolean;
  values: Record<string, EntitlementValue>;
  overrides: Record<string, EntitlementValue>;
  overrideExpiresAt: Date | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
}

export interface ConsumeQuotaOptions {
  idempotencyKey: string;
  refType: string;
  refId: string;
  workspaceId?: string;
}

export interface ConsumeQuotaResult {
  consumed: boolean;
  alreadyConsumed: boolean;
  softOverage: boolean;
  unlimited: boolean;
  bucketKey: string;
  amount: number;
  used: number;
  granted: number;
  remaining: number;
  resetsAt: Date | null;
  eventIds: string[];
}

export interface RefundQuotaOptions {
  idempotencyKey: string;
  workspaceId?: string;
}

export interface AssertWithinLimitOptions {
  delta?: number;
  workspaceId?: string;
  currentOverride?: number;
}

export interface EntitlementServicePort {
  get(workspaceId?: string): Promise<ResolvedEntitlements>;
  assertFeature(key: string, workspaceId?: string): Promise<void>;
  assertWithinLimit(key: string, options?: AssertWithinLimitOptions): Promise<void>;
  canCreateTicket(): Promise<boolean>;
  consume(
    bucketKey: string,
    amount: number,
    options: ConsumeQuotaOptions,
  ): Promise<ConsumeQuotaResult>;
  refund(bucketKey: string, amount: number, options: RefundQuotaOptions): Promise<void>;
  usage(workspaceId?: string): Promise<UsageSummaryResponse>;
  invalidateCache(workspaceId?: string): void;
  ensureFreeSubscriptionForWorkspace(workspaceId: string): Promise<void>;
}
