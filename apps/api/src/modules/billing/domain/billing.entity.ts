import type {
  BillingInterval,
  BucketSource,
  EntitlementValue,
  FeatureType,
  InvoiceKind,
  InvoiceLineItem,
  InvoiceStatus,
  OveragePolicy,
  PaymentDirection,
  PaymentMethod,
  PaymentTxSource,
  PaymentTxStatus,
  PlanStatus,
  PlanVisibility,
  SubscriptionEventType,
  SubscriptionStatus,
} from '@kconnect/shared';

export interface FeatureEntity {
  id: string;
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
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface PlanVersionSnapshot {
  version: number;
  entitlements: Record<string, EntitlementValue>;
  savedAt: Date;
}

export interface PlanEntity {
  id: string;
  code: string;
  name: string;
  description: string;
  status: PlanStatus;
  visibility: PlanVisibility;
  trialDays: number;
  isDefaultPlan: boolean;
  sort: number;
  entitlements: Record<string, EntitlementValue>;
  planVersion: number;
  versionHistory: PlanVersionSnapshot[];
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface PlanPriceEntity {
  id: string;
  planId: string;
  interval: BillingInterval;
  currency: 'VND';
  amount: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface AddOnPackEntity {
  id: string;
  code: string;
  name: string;
  description: string;
  bucketKey: string;
  quantity: number;
  priceAmount: number;
  currency: 'VND';
  validityDays: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface PendingSubscriptionChange {
  planId: string;
  priceId: string | null;
  interval: BillingInterval;
  effectiveAt: Date;
}

export interface SubscriptionEntity {
  id: string;
  workspaceId: string;
  planId: string;
  planVersion: number;
  priceId: string | null;
  interval: BillingInterval;
  status: SubscriptionStatus;
  currentPeriodStart: Date;
  currentPeriodEnd: Date | null;
  trialEndsAt: Date | null;
  trialUsed: boolean;
  cancelAtPeriodEnd: boolean;
  cancelledAt: Date | null;
  pendingChange: PendingSubscriptionChange | null;
  entitlementOverrides: Record<string, EntitlementValue>;
  overrideExpiresAt: Date | null;
  lastInvoiceId: string | null;
  graceEndsAt: Date | null;
  dunningStep: number;
  dunningPaused: boolean;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface SubscriptionEventEntity {
  id: string;
  workspaceId: string;
  subscriptionId: string;
  type: SubscriptionEventType;
  actorUserId: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface UsageBucketEntity {
  id: string;
  workspaceId: string;
  bucketKey: string;
  source: BucketSource;
  sourceRef: string | null;
  granted: number;
  used: number;
  periodStart: Date | null;
  periodEnd: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface UsageEventEntity {
  id: string;
  workspaceId: string;
  bucketKey: string;
  bucketId: string;
  amount: number;
  idempotencyKey: string;
  refType: string;
  refId: string;
  createdAt: Date;
}

export interface InvoiceBillingSnapshot {
  companyName: string | null;
  taxCode: string | null;
  address: string | null;
  invoiceEmail: string | null;
}

export interface InvoiceEntity {
  id: string;
  workspaceId: string;
  number: string;
  kind: InvoiceKind;
  subscriptionId: string | null;
  planId: string | null;
  priceId: string | null;
  interval: BillingInterval | null;
  addOnPackId: string | null;
  addOnQuantity: number | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  lines: InvoiceLineItem[];
  subtotal: number;
  discountTotal: number;
  creditApplied: number;
  taxTotal: number;
  total: number;
  currency: 'VND';
  amountPaid: number;
  amountRemaining: number;
  overpaidAmount: number;
  status: InvoiceStatus;
  paymentCode: string;
  paymentMethod: PaymentMethod;
  dueAt: Date;
  expiresAt: Date;
  paidAt: Date | null;
  appliedToSubscriptionAt: Date | null;
  isLatePayment: boolean;
  voidedAt: Date | null;
  voidReason: string | null;
  billingSnapshot: InvoiceBillingSnapshot;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface PaymentEntity {
  id: string;
  workspaceId: string;
  invoiceId: string;
  transactionId: string | null;
  amount: number;
  direction: PaymentDirection;
  method: PaymentMethod;
  paidAt: Date;
  recordedBy: string | null;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface PaymentTransactionEntity {
  id: string;
  sepayId: number;
  gateway: string;
  accountNumber: string;
  subAccount: string | null;
  transactionDate: Date;
  transferType: PaymentDirection;
  transferAmount: number;
  accumulated: number | null;
  code: string | null;
  content: string;
  referenceCode: string | null;
  description: string | null;
  source: PaymentTxSource;
  authOk: boolean;
  status: PaymentTxStatus;
  invoiceId: string | null;
  workspaceId: string | null;
  matchedBy: 'auto' | 'admin' | null;
  matchedAt: Date | null;
  note: string | null;
  raw: Record<string, unknown>;
  receivedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}
