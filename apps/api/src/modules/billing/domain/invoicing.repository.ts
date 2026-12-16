import type {
  BillingInterval,
  EntitlementValue,
  InvoiceKind,
  InvoiceLineItem,
  InvoiceStatus,
  PaymentDirection,
  PaymentMethod,
  PaymentTxSource,
  PaymentTxStatus,
  SepayWebhookPayload,
} from '@kconnect/shared';
import type {
  InvoiceBillingSnapshot,
  InvoiceEntity,
  PaymentEntity,
  PaymentTransactionEntity,
} from './billing.entity';

export const INVOICING_REPOSITORY = Symbol('INVOICING_REPOSITORY');
export const PLAN_RESOURCE_LOCK_PORT = Symbol('PLAN_RESOURCE_LOCK_PORT');
export const SEPAY_API_CLIENT_PORT = Symbol('SEPAY_API_CLIENT_PORT');

export interface CreateInvoiceInput {
  workspaceId: string;
  kind: InvoiceKind;
  subscriptionId: string | null;
  planId: string | null;
  priceId: string | null;
  interval: BillingInterval | null;
  addOnPackId?: string | null;
  addOnQuantity?: number | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  lines: InvoiceLineItem[];
  subtotal: number;
  discountTotal?: number;
  creditApplied?: number;
  taxTotal?: number;
  total: number;
  status?: InvoiceStatus;
  paymentCode: string;
  paymentMethod?: PaymentMethod;
  dueAt: Date;
  expiresAt: Date;
  paidAt?: Date | null;
  billingSnapshot: InvoiceBillingSnapshot;
  createdBy: string | null;
}

export interface AtomicInvoicePaymentResult {
  outcome: 'paid' | 'partial' | 'already_paid' | 'void_or_too_old' | 'not_found';
  invoice: InvoiceEntity | null;
  overpaidDelta: number;
  isLatePayment: boolean;
}

export interface InsertPaymentTxInput {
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
  raw: Record<string, unknown>;
  receivedAt: Date;
}

export interface DailyReconciliationReport {
  date: string;
  bank_inflow_total: number;
  bank_inflow_count: number;
  matched_invoice_total: number;
  matched_invoice_count: number;
  unmatched_tx_count: number;
  unmatched_tx_total: number;
  overpaid_credited_total: number;
  discrepancy_vnd: number;
}

export interface InvoicingRepository {
  runPaymentTransaction<T>(work: () => Promise<T>): Promise<T>;
  readPollCursor(): Promise<Date | null>;
  savePollCursor(value: Date): Promise<void>;
  saveDailyReport(report: DailyReconciliationReport): Promise<boolean>;
  countStaleUnmatched(before: Date): Promise<number>;
  nextInvoiceNumber(now: Date): Promise<string>;
  createInvoice(input: CreateInvoiceInput): Promise<InvoiceEntity>;
  findInvoiceById(id: string): Promise<InvoiceEntity | null>;
  findInvoiceByWorkspaceAndId(workspaceId: string, id: string): Promise<InvoiceEntity | null>;
  findInvoiceByPaymentCode(paymentCode: string): Promise<InvoiceEntity | null>;
  findOpenRenewalInvoice(workspaceId: string, periodStart: Date): Promise<InvoiceEntity | null>;
  listInvoicesByWorkspace(workspaceId: string, limit?: number): Promise<InvoiceEntity[]>;
  listAllInvoices(filter?: {
    workspaceId?: string;
    status?: InvoiceStatus;
    code?: string;
    skip?: number;
    limit?: number;
  }): Promise<InvoiceEntity[]>;
  expireOverdueOpenInvoices(now: Date): Promise<number>;
  recordInvoiceCredit(
    id: string,
    amount: number,
    previous: number,
    full: boolean,
  ): Promise<InvoiceEntity | null>;
  voidInvoice(id: string, reason: string, now: Date): Promise<InvoiceEntity | null>;
  extendInvoiceExpiry(id: string, newExpiresAt: Date): Promise<InvoiceEntity | null>;
  regeneratePaymentCode(id: string, newCode: string): Promise<InvoiceEntity | null>;
  applyPaymentToInvoiceAtomically(params: {
    invoiceId: string;
    amount: number;
    now: Date;
    maxLateDays: number;
    method?: PaymentMethod;
  }): Promise<AtomicInvoicePaymentResult>;
  claimPaidInvoiceForSubscriptionApplication(
    invoiceId: string,
    now: Date,
  ): Promise<InvoiceEntity | null>;
  listPaidUnappliedInvoices(limit?: number): Promise<InvoiceEntity[]>;

  createPayment(input: {
    workspaceId: string;
    invoiceId: string;
    transactionId: string | null;
    amount: number;
    direction: PaymentDirection;
    method: PaymentMethod;
    paidAt: Date;
    recordedBy: string | null;
    note: string | null;
  }): Promise<PaymentEntity>;
  listPaymentsByInvoice(invoiceId: string): Promise<PaymentEntity[]>;

  insertTransactionIdempotent(
    input: InsertPaymentTxInput,
  ): Promise<{ inserted: boolean; transaction: PaymentTransactionEntity }>;
  findTransactionById(id: string): Promise<PaymentTransactionEntity | null>;
  updateTransactionStatus(
    id: string,
    patch: {
      status: PaymentTxStatus;
      invoiceId?: string | null;
      workspaceId?: string | null;
      matchedBy?: 'auto' | 'admin' | null;
      matchedAt?: Date | null;
      creditedAmount?: number;
      note?: string | null;
    },
  ): Promise<PaymentTransactionEntity | null>;
  listTransactions(filter?: {
    status?: PaymentTxStatus;
    workspaceId?: string;
    code?: string;
    transferAmount?: number;
    invoiceId?: string;
    date?: string;
    skip?: number;
    limit?: number;
  }): Promise<PaymentTransactionEntity[]>;
  getDailyReconciliationReport(date: Date): Promise<DailyReconciliationReport>;
}

export interface PlanResourceLockPort {
  lockOverLimitResources(
    workspaceId: string,
    targetEntitlements: Record<string, EntitlementValue>,
  ): Promise<Record<string, number>>;
  restoreLockedResources(workspaceId: string): Promise<Record<string, number>>;
}

export interface SepayApiClientPort {
  fetchTransactions(params: {
    accountNumber?: string;
    sinceDate: Date;
    untilDate?: Date;
    limit?: number;
  }): Promise<SepayWebhookPayload[]>;
}
