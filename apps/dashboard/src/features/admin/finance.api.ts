import type {
  BillingInterval,
  SubscriptionStatus,
  PaymentTxStatus,
  PaymentDirection,
  PaymentMethod,
} from '@kconnect/shared';
import type { BillingInvoiceDto } from '@/features/billing/api/billing.api';
import { apiClient } from '@/lib/http/api.client';
import { csvCell, saveFile } from './admin.api';

export type SubscriptionRow = {
  id: string;
  workspace_id: string;
  plan_id: string;
  plan_version: number;
  status: SubscriptionStatus;
  interval: BillingInterval | null;
  current_period_end: string | null;
  trial_ends_at: string | null;
  cancel_at_period_end: boolean;
  dunning_step: number;
  dunning_paused: boolean;
};
export type BankTransfer = {
  id: string;
  sepay_id: number;
  status: PaymentTxStatus;
  transfer_type: PaymentDirection;
  transfer_amount: number;
  code: string | null;
  content: string;
  source: string;
  transaction_date: string;
  invoice_id: string | null;
  workspace_id: string | null;
};
export type Invoice = BillingInvoiceDto & {
  applied_to_subscription_at: string | null;
  void_reason: string | null;
};
export type InvoiceData = Invoice & {
  payments: {
    id: string;
    amount: number;
    reference: string | null;
    transaction_id: string | null;
    method: PaymentMethod;
    direction: PaymentDirection;
    paid_at: string;
  }[];
  transactions: BankTransfer[];
};
export type Report = {
  date: string;
  bank_inflow_total: number;
  bank_inflow_count: number;
  matched_invoice_total: number;
  matched_invoice_count: number;
  unmatched_tx_total: number;
  unmatched_tx_count: number;
  overpaid_credited_total: number;
  discrepancy_vnd: number;
};
export type Filters = Record<string, string>;
export const pageSize = 25;

export function loadRows<T>(
  path: string,
  filters: Filters,
  page: number,
  signal?: AbortSignal,
  limit = pageSize,
) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) });
  for (const [key, value] of Object.entries(filters))
    if (value.trim()) query.set(key, value.trim());
  return apiClient.request<T[]>('/admin/' + path + '?' + query.toString(), { signal });
}
export async function exportTransfers(filters: Filters) {
  const keys = [
    'sepay_id',
    'transaction_date',
    'transfer_type',
    'transfer_amount',
    'code',
    'content',
    'status',
    'source',
    'workspace_id',
    'invoice_id',
  ] as const;
  const lines = [keys.join(',')];
  const seen = new Set<string>();
  for (let page = 1; ; page++) {
    const rows = await loadRows<BankTransfer>(
      'payment-transactions',
      filters,
      page,
      undefined,
      100,
    );
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      lines.push(keys.map((key) => csvCell(row[key])).join(','));
    }
    if (rows.length < 100) break;
  }
  saveFile(
    new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
    'transactions.csv',
  );
}
