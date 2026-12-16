import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted, type Connection } from 'mongoose';
import type {
  InvoiceStatus,
  PaymentDirection,
  PaymentMethod,
  PaymentTxStatus,
} from '@kconnect/shared';
import { nextInvoiceNumberFromDb } from '../../../../infrastructure/database/invoice-sequence.util';
import type {
  InvoiceEntity,
  PaymentEntity,
  PaymentTransactionEntity,
} from '../../domain/billing.entity';
import type {
  AtomicInvoicePaymentResult,
  CreateInvoiceInput,
  DailyReconciliationReport,
  InsertPaymentTxInput,
  InvoicingRepository,
} from '../../domain/invoicing.repository';
import { InvoiceSchemaModel, type InvoiceDocument } from '../schemas/invoice.schema';
import {
  PaymentTransactionSchemaModel,
  type PaymentTransactionDocument,
} from '../schemas/payment-transaction.schema';
import { PaymentSchemaModel, type PaymentDocument } from '../schemas/payment.schema';

const DAY_MS = 24 * 60 * 60 * 1000;

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: number }).code === 11000
  );
}

function toInvoiceEntity(doc: InvoiceDocument): InvoiceEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    number: doc.number,
    kind: doc.kind,
    subscriptionId: doc.subscription_id ? doc.subscription_id.toString() : null,
    planId: doc.plan_id ? doc.plan_id.toString() : null,
    priceId: doc.price_id ? doc.price_id.toString() : null,
    interval: doc.interval ?? null,
    addOnPackId: doc.add_on_pack_id ? doc.add_on_pack_id.toString() : null,
    addOnQuantity: doc.add_on_quantity ?? null,
    periodStart: doc.period_start ?? null,
    periodEnd: doc.period_end ?? null,
    lines: (doc.lines ?? []).map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unit_amount: l.unit_amount,
      amount: l.amount,
      ref_type: l.ref_type ?? null,
      ref_id: l.ref_id ?? null,
    })),
    subtotal: doc.subtotal,
    discountTotal: doc.discount_total,
    creditApplied: doc.credit_applied ?? 0,
    taxTotal: doc.tax_total,
    total: doc.total,
    currency: doc.currency,
    amountPaid: doc.amount_paid,
    amountRemaining: doc.amount_remaining,
    overpaidAmount: doc.overpaid_amount,
    status: doc.status,
    paymentCode: doc.payment_code,
    paymentMethod: doc.payment_method,
    dueAt: doc.due_at,
    expiresAt: doc.expires_at,
    paidAt: doc.paid_at ?? null,
    appliedToSubscriptionAt: doc.applied_to_subscription_at ?? null,
    isLatePayment: Boolean(doc.is_late_payment),
    voidedAt: doc.voided_at ?? null,
    voidReason: doc.void_reason ?? null,
    billingSnapshot: {
      companyName: doc.billing_snapshot?.company_name ?? null,
      taxCode: doc.billing_snapshot?.tax_code ?? null,
      address: doc.billing_snapshot?.address ?? null,
      invoiceEmail: doc.billing_snapshot?.invoice_email ?? null,
    },
    createdBy: doc.created_by ? doc.created_by.toString() : null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toPaymentEntity(doc: PaymentDocument): PaymentEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    invoiceId: doc.invoice_id.toString(),
    transactionId: doc.transaction_id ? doc.transaction_id.toString() : null,
    amount: doc.amount,
    direction: doc.direction,
    method: doc.method,
    paidAt: doc.paid_at,
    recordedBy: doc.recorded_by ? doc.recorded_by.toString() : null,
    note: doc.note ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toPaymentTxEntity(doc: PaymentTransactionDocument): PaymentTransactionEntity {
  return {
    id: doc._id.toString(),
    sepayId: doc.sepay_id,
    gateway: doc.gateway,
    accountNumber: doc.account_number,
    subAccount: doc.sub_account ?? null,
    transactionDate: doc.transaction_date,
    transferType: doc.transfer_type,
    transferAmount: doc.transfer_amount,
    accumulated: doc.accumulated ?? null,
    code: doc.code ?? null,
    content: doc.content,
    referenceCode: doc.reference_code ?? null,
    description: doc.description ?? null,
    source: doc.source,
    authOk: Boolean(doc.auth_ok),
    status: doc.status,
    invoiceId: doc.invoice_id ? doc.invoice_id.toString() : null,
    workspaceId: doc.workspace_id ? doc.workspace_id.toString() : null,
    matchedBy: doc.matched_by ?? null,
    matchedAt: doc.matched_at ?? null,
    note: doc.note ?? null,
    raw: doc.raw ?? {},
    receivedAt: doc.received_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class InvoicingMongoRepository implements InvoicingRepository {
  constructor(
    @InjectModel(InvoiceSchemaModel.name)
    private readonly invoiceModel: Model<InvoiceDocument>,
    @InjectModel(PaymentSchemaModel.name)
    private readonly paymentModel: Model<PaymentDocument>,
    @InjectModel(PaymentTransactionSchemaModel.name)
    private readonly txModel: Model<PaymentTransactionDocument>,
    @InjectModel('SepayPollCursor')
    private readonly cursors: Model<{ _id: string; key: string; value: Date }>,
    @InjectModel('SepayDailyReport')
    private readonly reports: Model<{ _id: string } & DailyReconciliationReport>,
    @InjectConnection()
    private readonly connection: Connection,
  ) {}

  async nextInvoiceNumber(now: Date): Promise<string> {
    return nextInvoiceNumberFromDb(this.connection, now);
  }

  async createInvoice(input: CreateInvoiceInput): Promise<InvoiceEntity> {
    const number = await this.nextInvoiceNumber(new Date());
    const status = input.status ?? (input.total === 0 ? 'paid' : 'open');
    const amountPaid = status === 'paid' ? input.total : 0;
    const amountRemaining = status === 'paid' ? 0 : input.total;

    const doc = await this.invoiceModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      number,
      kind: input.kind,
      subscription_id: input.subscriptionId ? new Types.ObjectId(input.subscriptionId) : null,
      plan_id: input.planId ? new Types.ObjectId(input.planId) : null,
      price_id: input.priceId ? new Types.ObjectId(input.priceId) : null,
      interval: input.interval,
      add_on_pack_id: input.addOnPackId ? new Types.ObjectId(input.addOnPackId) : null,
      add_on_quantity: input.addOnQuantity ?? null,
      period_start: input.periodStart,
      period_end: input.periodEnd,
      lines: input.lines.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        unit_amount: l.unit_amount,
        amount: l.amount,
        ref_type: l.ref_type ?? null,
        ref_id: l.ref_id ?? null,
      })),
      subtotal: Math.trunc(input.subtotal),
      discount_total: Math.trunc(input.discountTotal ?? 0),
      credit_applied: Math.trunc(input.creditApplied ?? 0),
      tax_total: Math.trunc(input.taxTotal ?? 0),
      total: Math.trunc(input.total),
      currency: 'VND',
      amount_paid: amountPaid,
      amount_remaining: amountRemaining,
      overpaid_amount: 0,
      status,
      payment_code: input.paymentCode,
      payment_method: input.paymentMethod ?? 'sepay_bank_transfer',
      due_at: input.dueAt,
      expires_at: input.expiresAt,
      paid_at: input.paidAt ?? (status === 'paid' ? new Date() : null),
      applied_to_subscription_at: input.kind === 'credit_note' ? new Date() : null,
      is_late_payment: false,
      voided_at: null,
      void_reason: null,
      billing_snapshot: {
        company_name: input.billingSnapshot.companyName,
        tax_code: input.billingSnapshot.taxCode,
        address: input.billingSnapshot.address,
        invoice_email: input.billingSnapshot.invoiceEmail,
      },
      created_by: input.createdBy ? new Types.ObjectId(input.createdBy) : null,
    });
    return toInvoiceEntity(doc);
  }

  async findInvoiceById(id: string): Promise<InvoiceEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.invoiceModel.findById(new Types.ObjectId(id)).exec();
    return doc ? toInvoiceEntity(doc) : null;
  }

  async findInvoiceByWorkspaceAndId(
    workspaceId: string,
    id: string,
  ): Promise<InvoiceEntity | null> {
    if (!Types.ObjectId.isValid(workspaceId) || !Types.ObjectId.isValid(id)) return null;
    const doc = await this.invoiceModel
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toInvoiceEntity(doc) : null;
  }

  async findInvoiceByPaymentCode(paymentCode: string): Promise<InvoiceEntity | null> {
    const doc = await this.invoiceModel
      .findOne({ payment_code: paymentCode.trim().toUpperCase() })
      .exec();
    return doc ? toInvoiceEntity(doc) : null;
  }

  async findOpenRenewalInvoice(
    workspaceId: string,
    periodStart: Date,
  ): Promise<InvoiceEntity | null> {
    if (!Types.ObjectId.isValid(workspaceId)) return null;
    const doc = await this.invoiceModel
      .findOne({
        workspace_id: new Types.ObjectId(workspaceId),
        kind: 'subscription',
        status: 'open',
        period_start: periodStart,
      })
      .exec();
    return doc ? toInvoiceEntity(doc) : null;
  }

  async listInvoicesByWorkspace(workspaceId: string, limit = 50): Promise<InvoiceEntity[]> {
    if (!Types.ObjectId.isValid(workspaceId)) return [];
    const docs = await this.invoiceModel
      .find({ workspace_id: new Types.ObjectId(workspaceId) })
      .sort({ created_at: -1 })
      .limit(limit)
      .exec();
    return docs.map(toInvoiceEntity);
  }

  async listAllInvoices(filter?: {
    workspaceId?: string;
    status?: InvoiceStatus;
    code?: string;
    skip?: number;
    limit?: number;
  }): Promise<InvoiceEntity[]> {
    const query: Record<string, unknown> = {};
    if (filter?.workspaceId && Types.ObjectId.isValid(filter.workspaceId)) {
      query.workspace_id = new Types.ObjectId(filter.workspaceId);
    }
    if (filter?.status) {
      query.status = filter.status;
    }
    if (filter?.code) {
      const code = filter.code.trim().toUpperCase();
      query.$or = trusted([
        { payment_code: code },
        { number: code },
        ...(Types.ObjectId.isValid(code) ? [{ _id: new Types.ObjectId(code) }] : []),
      ]);
    }
    const docs = await this.invoiceModel
      .find(query)
      .sort({ created_at: -1, _id: -1 })
      .skip(filter?.skip ?? 0)
      .limit(filter?.limit ?? 100)
      .exec();
    return docs.map(toInvoiceEntity);
  }

  async expireOverdueOpenInvoices(now: Date): Promise<number> {
    const res = await this.invoiceModel
      .updateMany(
        { status: 'open', expires_at: trusted({ $lte: now }) },
        trusted({ $set: { status: 'expired' } }),
      )
      .exec();
    return res.modifiedCount;
  }

  async recordInvoiceCredit(id: string, amount: number, previous: number, full: boolean) {
    const doc = await this.invoiceModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(id),
          status: 'paid',
          credited_amount: previous || trusted({ $in: [0, null] }),
        },
        trusted({
          $inc: { credited_amount: amount },
          ...(full ? { $set: { status: 'refunded' } } : {}),
        }),
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? toInvoiceEntity(doc) : null;
  }

  async voidInvoice(id: string, reason: string, now: Date): Promise<InvoiceEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.invoiceModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), status: trusted({ $in: ['open', 'expired'] }) },
        trusted({ $set: { status: 'void', voided_at: now, void_reason: reason } }),
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? toInvoiceEntity(doc) : null;
  }

  async extendInvoiceExpiry(id: string, newExpiresAt: Date): Promise<InvoiceEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.invoiceModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), status: trusted({ $in: ['open', 'expired'] }) },
        trusted({ $set: { expires_at: newExpiresAt, status: 'open' } }),
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? toInvoiceEntity(doc) : null;
  }

  async regeneratePaymentCode(id: string, newCode: string): Promise<InvoiceEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.invoiceModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), status: trusted({ $in: ['open', 'expired'] }) },
        trusted({ $set: { payment_code: newCode.trim().toUpperCase(), status: 'open' } }),
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? toInvoiceEntity(doc) : null;
  }

  /**
   * Atomically applies a bank transfer amount to an open or recently-expired (<= 30 days) invoice
   * per docs/19 §5.2 & §5.3. Handles exact, partial, overpay, late, and duplicate cases safely.
   */
  async applyPaymentToInvoiceAtomically(params: {
    invoiceId: string;
    amount: number;
    now: Date;
    maxLateDays: number;
    method?: PaymentMethod;
  }): Promise<AtomicInvoicePaymentResult> {
    if (!Types.ObjectId.isValid(params.invoiceId)) {
      return { outcome: 'not_found', invoice: null, overpaidDelta: 0, isLatePayment: false };
    }
    const oid = new Types.ObjectId(params.invoiceId);
    const existing = await this.invoiceModel.findById(oid).exec();
    if (!existing) {
      return { outcome: 'not_found', invoice: null, overpaidDelta: 0, isLatePayment: false };
    }

    if (existing.status === 'paid') {
      return {
        outcome: 'already_paid',
        invoice: toInvoiceEntity(existing),
        overpaidDelta: Math.trunc(params.amount),
        isLatePayment: false,
      };
    }

    if (existing.status === 'void' || existing.status === 'refunded') {
      return {
        outcome: 'void_or_too_old',
        invoice: toInvoiceEntity(existing),
        overpaidDelta: 0,
        isLatePayment: false,
      };
    }

    const isExpired =
      existing.status === 'expired' || existing.expires_at.getTime() < params.now.getTime();
    if (isExpired) {
      const daysPastExpiry = (params.now.getTime() - existing.expires_at.getTime()) / DAY_MS;
      if (daysPastExpiry > params.maxLateDays) {
        return {
          outcome: 'void_or_too_old',
          invoice: toInvoiceEntity(existing),
          overpaidDelta: 0,
          isLatePayment: true,
        };
      }
    }

    const addAmount = Math.trunc(params.amount);

    // All related amounts and the terminal status change in one conditional write.
    // A concurrent writer causes a transaction retry, never a stale finalization.
    const newPaid = existing.amount_paid + addAmount;
    const isPaid = newPaid >= existing.total;
    const overpaid = Math.max(0, newPaid - existing.total);
    const finalized = await this.invoiceModel
      .findOneAndUpdate(
        {
          _id: oid,
          status: existing.status,
          amount_paid: existing.amount_paid,
          expires_at: existing.expires_at,
        },
        trusted({
          $set: {
            amount_paid: newPaid,
            amount_remaining: Math.max(0, existing.total - newPaid),
            overpaid_amount: overpaid,
            status: isPaid ? 'paid' : 'open',
            ...(isPaid ? { paid_at: params.now } : {}),
            ...(params.method ? { payment_method: params.method } : {}),
            ...(isExpired ? { is_late_payment: true } : {}),
          },
        }),
        { returnDocument: 'after' },
      )
      .exec();
    if (!finalized) return this.applyPaymentToInvoiceAtomically(params);

    return {
      outcome: isPaid ? 'paid' : 'partial',
      invoice: toInvoiceEntity(finalized),
      overpaidDelta: Math.max(0, overpaid - existing.overpaid_amount),
      isLatePayment: isExpired,
    };
  }

  /**
   * Atomically claims a paid invoice for subscription application (ensures idempotency across
   * concurrent webhook and PaymentReconcileJob executions, T-PAY-08).
   */
  async claimPaidInvoiceForSubscriptionApplication(
    invoiceId: string,
    now: Date,
  ): Promise<InvoiceEntity | null> {
    if (!Types.ObjectId.isValid(invoiceId)) return null;
    const doc = await this.invoiceModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(invoiceId),
          status: 'paid',
          applied_to_subscription_at: null,
        },
        trusted({ $set: { applied_to_subscription_at: now } }),
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? toInvoiceEntity(doc) : null;
  }

  async listPaidUnappliedInvoices(limit = 50): Promise<InvoiceEntity[]> {
    const docs = await this.invoiceModel
      .find({ status: 'paid', applied_to_subscription_at: null })
      .sort({ paid_at: 1 })
      .limit(limit)
      .exec();
    return docs.map(toInvoiceEntity);
  }

  async createPayment(input: {
    workspaceId: string;
    invoiceId: string;
    transactionId: string | null;
    amount: number;
    direction: PaymentDirection;
    method: PaymentMethod;
    paidAt: Date;
    recordedBy: string | null;
    note: string | null;
  }): Promise<PaymentEntity> {
    const doc = await this.paymentModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      invoice_id: new Types.ObjectId(input.invoiceId),
      transaction_id: input.transactionId ? new Types.ObjectId(input.transactionId) : null,
      amount: Math.trunc(input.amount),
      direction: input.direction,
      method: input.method,
      paid_at: input.paidAt,
      recorded_by: input.recordedBy ? new Types.ObjectId(input.recordedBy) : null,
      note: input.note,
    });
    return toPaymentEntity(doc);
  }

  async listPaymentsByInvoice(invoiceId: string): Promise<PaymentEntity[]> {
    if (!Types.ObjectId.isValid(invoiceId)) return [];
    const docs = await this.paymentModel
      .find({ invoice_id: new Types.ObjectId(invoiceId) })
      .sort({ paid_at: 1 })
      .exec();
    return docs.map(toPaymentEntity);
  }

  async insertTransactionIdempotent(
    input: InsertPaymentTxInput,
  ): Promise<{ inserted: boolean; transaction: PaymentTransactionEntity }> {
    try {
      const doc = await this.txModel.create({
        sepay_id: input.sepayId,
        gateway: input.gateway,
        account_number: input.accountNumber,
        sub_account: input.subAccount,
        transaction_date: input.transactionDate,
        transfer_type: input.transferType,
        transfer_amount: Math.trunc(input.transferAmount),
        accumulated: input.accumulated,
        code: input.code,
        content: input.content,
        reference_code: input.referenceCode,
        description: input.description,
        source: input.source,
        auth_ok: input.authOk,
        status: input.status,
        invoice_id: null,
        workspace_id: null,
        matched_by: null,
        matched_at: null,
        note: null,
        raw: input.raw,
        received_at: input.receivedAt,
      });
      return { inserted: true, transaction: toPaymentTxEntity(doc) };
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        const existing = await this.txModel.findOne({ sepay_id: input.sepayId }).exec();
        if (existing) {
          return { inserted: false, transaction: toPaymentTxEntity(existing) };
        }
      }
      throw err;
    }
  }

  async findTransactionById(id: string): Promise<PaymentTransactionEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.txModel.findById(new Types.ObjectId(id)).exec();
    return doc ? toPaymentTxEntity(doc) : null;
  }

  async updateTransactionStatus(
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
  ): Promise<PaymentTransactionEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const set: Record<string, unknown> = { status: patch.status };
    if (patch.invoiceId !== undefined) {
      set.invoice_id = patch.invoiceId ? new Types.ObjectId(patch.invoiceId) : null;
    }
    if (patch.workspaceId !== undefined) {
      set.workspace_id = patch.workspaceId ? new Types.ObjectId(patch.workspaceId) : null;
    }
    if (patch.matchedBy !== undefined) set.matched_by = patch.matchedBy;
    if (patch.matchedAt !== undefined) set.matched_at = patch.matchedAt;
    if (patch.creditedAmount !== undefined) set.credited_amount = patch.creditedAmount;
    if (patch.note !== undefined) set.note = patch.note;

    const doc = await this.txModel
      .findByIdAndUpdate(new Types.ObjectId(id), trusted({ $set: set }), {
        returnDocument: 'after',
      })
      .exec();
    return doc ? toPaymentTxEntity(doc) : null;
  }

  async listTransactions(filter?: {
    status?: PaymentTxStatus;
    workspaceId?: string;
    code?: string;
    transferAmount?: number;
    invoiceId?: string;
    date?: string;
    skip?: number;
    limit?: number;
  }): Promise<PaymentTransactionEntity[]> {
    const query: Record<string, unknown> = {};
    if (filter?.status) query.status = filter.status;
    if (filter?.workspaceId && Types.ObjectId.isValid(filter.workspaceId)) {
      query.workspace_id = new Types.ObjectId(filter.workspaceId);
    }
    if (filter?.code) {
      query.code = filter.code.trim().toUpperCase();
    }
    if (filter?.invoiceId) query.invoice_id = new Types.ObjectId(filter.invoiceId);
    if (filter?.transferAmount !== undefined) query.transfer_amount = filter.transferAmount;
    if (filter?.date) {
      const start = new Date(filter.date + 'T00:00:00+07:00');
      query.transaction_date = trusted({ $gte: start, $lt: new Date(start.getTime() + DAY_MS) });
    }
    const docs = await this.txModel
      .find(query)
      .sort({ received_at: -1, _id: -1 })
      .skip(filter?.skip ?? 0)
      .limit(filter?.limit ?? 100)
      .exec();
    return docs.map(toPaymentTxEntity);
  }

  runPaymentTransaction<T>(work: () => Promise<T>): Promise<T> {
    return this.connection.transaction(work);
  }

  async readPollCursor(): Promise<Date | null> {
    const cursor = await this.cursors.findOne({ _id: 'sepay_poll_cursor' });
    return cursor?.value ?? null;
  }

  async savePollCursor(value: Date): Promise<void> {
    await this.cursors.updateOne(
      { _id: 'sepay_poll_cursor' },
      { $max: { value }, $setOnInsert: { key: 'sepay_poll_cursor' } },
      { upsert: true },
    );
  }

  async countStaleUnmatched(before: Date): Promise<number> {
    return this.txModel
      .countDocuments({
        status: 'unmatched',
        received_at: trusted({ $lt: before }),
      })
      .exec();
  }

  async saveDailyReport(report: DailyReconciliationReport): Promise<boolean> {
    const result = await this.reports.updateOne(
      { _id: report.date },
      { $set: report },
      { upsert: true },
    );
    return result.upsertedCount + result.modifiedCount > 0;
  }

  async getDailyReconciliationReport(date: Date): Promise<DailyReconciliationReport> {
    // SePay timestamps refer to the Vietnamese banking day, including late webhooks.
    const offset = 7 * 60 * 60 * 1000;
    const dateKey = new Date(date.getTime() + offset).toISOString().slice(0, 10);
    const start = new Date(dateKey + 'T00:00:00+07:00');
    const end = new Date(start.getTime() + DAY_MS);
    const transactions = await this.txModel
      .find({
        transfer_type: 'in',
        transaction_date: trusted({ $gte: start, $lt: end }),
        status: trusted({ $ne: 'ignored' }),
      })
      .select('_id transfer_amount credited_amount status invoice_id')
      .lean()
      .exec();
    const payments = await this.paymentModel
      .find({
        transaction_id: trusted({ $in: transactions.map((tx) => tx._id) }),
        direction: 'in',
      })
      .select('invoice_id transaction_id amount')
      .lean()
      .exec();

    // Old transfers predate credited_amount. Only the concluding transfer of
    // each invoice carries its overpayment, even when instalments span days.
    const legacy = transactions.filter(
      (tx) =>
        tx.credited_amount == null && tx.invoice_id && ['matched', 'error'].includes(tx.status),
    );
    const invoices = legacy.length
      ? await this.invoiceModel
          .find({ _id: trusted({ $in: legacy.map((tx) => tx.invoice_id) }) })
          .select('overpaid_amount')
          .lean()
          .exec()
      : [];
    const excess = new Map(
      invoices.map((invoice) => [String(invoice._id), invoice.overpaid_amount]),
    );
    const collected = new Map<string, number>();
    for (const payment of payments) {
      const id = String(payment.transaction_id);
      collected.set(id, (collected.get(id) ?? 0) + payment.amount);
    }

    const report: DailyReconciliationReport = {
      date: dateKey,
      bank_inflow_total: 0,
      bank_inflow_count: transactions.length,
      matched_invoice_total: 0,
      matched_invoice_count: new Set(payments.map((p) => String(p.invoice_id))).size,
      unmatched_tx_count: 0,
      unmatched_tx_total: 0,
      overpaid_credited_total: 0,
      discrepancy_vnd: 0,
    };
    for (const tx of transactions) {
      report.bank_inflow_total += tx.transfer_amount;
      if (tx.status === 'unmatched' || tx.status === 'received') {
        report.unmatched_tx_count++;
        report.unmatched_tx_total += tx.transfer_amount;
        continue;
      }
      const previousCredit =
        tx.status === 'duplicate'
          ? tx.transfer_amount
          : tx.status === 'partially_matched'
            ? 0
            : (excess.get(String(tx.invoice_id)) ?? 0);
      const credit = tx.credited_amount ?? previousCredit;
      const paid = collected.get(String(tx._id)) ?? 0;
      report.matched_invoice_total += Math.max(0, paid - credit);
      report.overpaid_credited_total += credit;
    }
    report.discrepancy_vnd =
      report.bank_inflow_total -
      report.matched_invoice_total -
      report.overpaid_credited_total -
      report.unmatched_tx_total;
    return report;
  }
}
