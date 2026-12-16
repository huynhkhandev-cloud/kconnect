import type {
  BillingInterval,
  BucketSource,
  EntitlementValue,
  FeatureType,
  OveragePolicy,
  PlanStatus,
  PlanVisibility,
  SubscriptionEventType,
  SubscriptionStatus,
} from '@kconnect/shared';
import type {
  AddOnPackEntity,
  FeatureEntity,
  PendingSubscriptionChange,
  PlanEntity,
  PlanPriceEntity,
  SubscriptionEntity,
  SubscriptionEventEntity,
  UsageBucketEntity,
} from './billing.entity';

export const BILLING_CATALOG_REPOSITORY = Symbol('BILLING_CATALOG_REPOSITORY');
export const USAGE_BUCKET_REPOSITORY = Symbol('USAGE_BUCKET_REPOSITORY');
export const GAUGE_COUNTER_PORT = Symbol('GAUGE_COUNTER_PORT');

export interface UpsertFeatureInput {
  key: string;
  type: FeatureType;
  unit: string | null;
  description: string;
  defaultValue: EntitlementValue;
  allowedValues: string[] | null;
  bucketKey: string | null;
  overagePolicy: OveragePolicy;
  isPublic: boolean;
  sort: number;
}

export interface CreatePlanInput {
  code: string;
  name: string;
  description: string;
  status: PlanStatus;
  visibility: PlanVisibility;
  trialDays: number;
  isDefaultPlan: boolean;
  sort: number;
  entitlements: Record<string, EntitlementValue>;
}

export interface UpdatePlanInput {
  name?: string;
  description?: string;
  status?: PlanStatus;
  visibility?: PlanVisibility;
  trialDays?: number;
  isDefaultPlan?: boolean;
  sort?: number;
  entitlements?: Record<string, EntitlementValue>;
  bumpPlanVersion?: boolean;
}

export interface CreatePlanPriceInput {
  planId: string;
  interval: BillingInterval;
  amount: number;
}

export interface UpsertAddOnPackInput {
  code: string;
  name: string;
  description: string;
  bucketKey: string;
  quantity: number;
  priceAmount: number;
  validityDays: number;
  isActive: boolean;
}

export interface CreateSubscriptionInput {
  workspaceId: string;
  planId: string;
  planVersion: number;
  priceId: string | null;
  interval: BillingInterval;
  status: SubscriptionStatus;
  currentPeriodStart: Date;
  currentPeriodEnd: Date | null;
  trialEndsAt?: Date | null;
  trialUsed?: boolean;
}

export interface UpdateSubscriptionInput {
  planId?: string;
  planVersion?: number;
  priceId?: string | null;
  interval?: BillingInterval;
  status?: SubscriptionStatus;
  currentPeriodStart?: Date;
  currentPeriodEnd?: Date | null;
  trialEndsAt?: Date | null;
  trialUsed?: boolean;
  cancelAtPeriodEnd?: boolean;
  cancelledAt?: Date | null;
  pendingChange?: PendingSubscriptionChange | null;
  entitlementOverrides?: Record<string, EntitlementValue>;
  overrideExpiresAt?: Date | null;
  lastInvoiceId?: string | null;
  graceEndsAt?: Date | null;
  dunningStep?: number;
  dunningPaused?: boolean;
}

export interface RecordSubscriptionEventInput {
  workspaceId: string;
  subscriptionId: string;
  type: SubscriptionEventType;
  actorUserId?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
}

export interface BillingCatalogRepository {
  listFeatures(): Promise<FeatureEntity[]>;
  findFeatureByKey(key: string): Promise<FeatureEntity | null>;
  upsertFeature(input: UpsertFeatureInput): Promise<FeatureEntity>;

  listPlans(filter?: { status?: PlanStatus; visibility?: PlanVisibility }): Promise<PlanEntity[]>;
  findPlanById(id: string): Promise<PlanEntity | null>;
  findPlanByCode(code: string): Promise<PlanEntity | null>;
  findDefaultPlan(): Promise<PlanEntity | null>;
  createPlan(input: CreatePlanInput): Promise<PlanEntity>;
  updatePlan(id: string, patch: UpdatePlanInput): Promise<PlanEntity | null>;

  listPlanPrices(planId?: string, onlyActive?: boolean): Promise<PlanPriceEntity[]>;
  findPlanPriceById(id: string): Promise<PlanPriceEntity | null>;
  findActivePrice(planId: string, interval: BillingInterval): Promise<PlanPriceEntity | null>;
  createPlanPrice(input: CreatePlanPriceInput): Promise<PlanPriceEntity>;

  listAddOnPacks(onlyActive?: boolean): Promise<AddOnPackEntity[]>;
  findAddOnPackById(id: string): Promise<AddOnPackEntity | null>;
  findAddOnPackByCode(code: string): Promise<AddOnPackEntity | null>;
  upsertAddOnPack(input: UpsertAddOnPackInput): Promise<AddOnPackEntity>;

  findSubscriptionByWorkspaceId(workspaceId: string): Promise<SubscriptionEntity | null>;
  listSubscriptions(filter?: {
    workspaceIds?: string[];
    status?: SubscriptionStatus;
    planId?: string;
    skip?: number;
    limit?: number;
  }): Promise<SubscriptionEntity[]>;
  createSubscription(input: CreateSubscriptionInput): Promise<SubscriptionEntity>;
  updateSubscription(
    subscriptionId: string,
    patch: UpdateSubscriptionInput,
  ): Promise<SubscriptionEntity | null>;
  migrateSubscriptionsToPlanVersion(planId: string, targetVersion: number): Promise<number>;

  recordSubscriptionEvent(input: RecordSubscriptionEventInput): Promise<SubscriptionEventEntity>;
  listSubscriptionEvents(workspaceId: string, limit?: number): Promise<SubscriptionEventEntity[]>;

  seedInitialCatalogIfEmpty(): Promise<void>;
}

export interface EnsurePlanBucketInput {
  workspaceId: string;
  bucketKey: string;
  granted: number;
  periodStart: Date;
  periodEnd: Date;
}

export interface CreateGrantBucketInput {
  workspaceId: string;
  bucketKey: string;
  source: Exclude<BucketSource, 'plan'>;
  sourceRef?: string | null;
  granted: number;
  expiresAt?: Date | null;
}

export interface AtomicConsumeInput {
  workspaceId: string;
  bucketKey: string;
  amount: number;
  idempotencyKey: string;
  refType: string;
  refId: string;
  now: Date;
  allowSoftOverage: boolean;
}

export interface AtomicConsumeOutcome {
  ok: boolean;
  alreadyConsumed: boolean;
  softOverage: boolean;
  eventIds: string[];
  totalUsed: number;
  totalGranted: number;
  resetsAt: Date | null;
}

export interface BucketDriftRecord {
  workspaceId: string;
  bucketId: string;
  bucketKey: string;
  bucketUsed: number;
  eventsSum: number;
  drift: number;
}

export interface UsageBucketRepository {
  ensurePlanBucket(input: EnsurePlanBucketInput): Promise<UsageBucketEntity>;
  createGrantBucket(input: CreateGrantBucketInput): Promise<UsageBucketEntity>;
  listActiveBuckets(
    workspaceId: string,
    now: Date,
    bucketKey?: string,
  ): Promise<UsageBucketEntity[]>;
  consumeAtomically(input: AtomicConsumeInput): Promise<AtomicConsumeOutcome>;
  refundAtomically(params: {
    workspaceId: string;
    bucketKey: string;
    amount: number;
    idempotencyKey: string;
  }): Promise<boolean>;
  reconcileDrift(now: Date): Promise<BucketDriftRecord[]>;
}

export interface GaugeCounterPort {
  measureGauge(workspaceId: string, featureKey: string): Promise<number>;
  measureAllGauges(workspaceId: string, featureKeys: string[]): Promise<Record<string, number>>;
}
