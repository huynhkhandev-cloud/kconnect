import type {
  BillingInterval,
  CheckoutRequest,
  InvoiceLineItem,
  PublicPlansResponse,
  PurchaseAddOnRequest,
  ScheduleDowngradeRequest,
  UsageSummaryResponse,
  WorkspaceBillingProfile,
} from '@kconnect/shared';
import { apiClient } from '@/lib/http/api.client';

export interface BillingSubscriptionSummary {
  subscription: {
    id: string;
    workspace_id: string;
    plan_id: string;
    plan_code: string;
    plan_name: string;
    plan_version: number;
    is_default_plan: boolean;
    interval: BillingInterval;
    status: 'active' | 'trialing' | 'past_due' | 'suspended';
    current_period_start: string;
    current_period_end: string | null;
    trial_ends_at: string | null;
    trial_used: boolean;
    cancel_at_period_end: boolean;
    cancelled_at: string | null;
    grace_ends_at: string | null;
    dunning_step: number;
    pending_change: {
      plan_id: string;
      plan_code: string | null;
      plan_name: string | null;
      interval: BillingInterval;
      effective_at: string;
    } | null;
  };
  credit_balance: number;
  billing_profile: WorkspaceBillingProfile;
  sepay_enabled: boolean;
}

export interface BillingInvoiceDto {
  id: string;
  workspace_id: string;
  number: string;
  kind: 'subscription' | 'upgrade' | 'addon' | 'credit_note';
  interval: BillingInterval | null;
  period_start: string | null;
  period_end: string | null;
  lines: InvoiceLineItem[];
  subtotal: number;
  discount_total: number;
  credit_applied: number;
  tax_total: number;
  total: number;
  currency: 'VND';
  amount_paid: number;
  amount_remaining: number;
  overpaid_amount: number;
  status: 'open' | 'paid' | 'expired' | 'void' | 'refunded';
  payment_code: string;
  payment_method: 'sepay_bank_transfer' | 'manual' | 'credit';
  due_at: string;
  expires_at: string;
  paid_at: string | null;
  is_late_payment: boolean;
  billing_snapshot: {
    company_name: string | null;
    tax_code: string | null;
    address: string | null;
    invoice_email: string | null;
  };
  created_at: string;
}

export interface InvoicePaymentDetailsResponse {
  invoice: BillingInvoiceDto;
  payment_references?: string[];
  sepay_enabled: boolean;
  qr_url: string | null;
  bank_details: {
    bank_code: string;
    account_number: string;
    account_name: string;
    amount: number;
    content: string;
  } | null;
}

export interface InvoiceStatusResponse {
  id: string;
  number: string;
  status: 'open' | 'paid' | 'expired' | 'void' | 'refunded';
  total: number;
  amount_paid: number;
  amount_remaining: number;
  paid_at: string | null;
  expires_at: string;
}

export function formatVnd(amount: number): string {
  return `${Math.trunc(amount).toLocaleString('vi-VN')} ₫`;
}

export const billingApi = {
  getPublicPlans(): Promise<PublicPlansResponse> {
    return apiClient.request<PublicPlansResponse>('/plans/public', { skipAuth: true });
  },

  getSubscription(): Promise<BillingSubscriptionSummary> {
    return apiClient.request<BillingSubscriptionSummary>('/billing/subscription');
  },

  getUsage(): Promise<UsageSummaryResponse> {
    return apiClient.request<UsageSummaryResponse>('/billing/usage');
  },

  startTrial(
    plan_code: string,
  ): Promise<{ plan_code: string; status: string; trial_ends_at: string }> {
    return apiClient.request('/billing/trial', { method: 'POST', body: { plan_code } });
  },

  checkout(input: CheckoutRequest): Promise<InvoicePaymentDetailsResponse> {
    return apiClient.request<InvoicePaymentDetailsResponse>('/billing/checkout', {
      method: 'POST',
      body: input,
    });
  },

  checkoutAddOn(input: PurchaseAddOnRequest): Promise<InvoicePaymentDetailsResponse> {
    return apiClient.request<InvoicePaymentDetailsResponse>('/billing/add-ons/checkout', {
      method: 'POST',
      body: input,
    });
  },

  scheduleDowngrade(input: ScheduleDowngradeRequest): Promise<{
    scheduled: boolean;
    target_plan_code: string;
    interval: BillingInterval;
    effective_at: string;
  }> {
    return apiClient.request('/billing/downgrade', { method: 'POST', body: input });
  },

  cancelSubscription(): Promise<{ cancel_at_period_end: boolean; effective_at: string }> {
    return apiClient.request('/billing/cancel', { method: 'POST' });
  },

  resubscribe(): Promise<{ cancel_at_period_end: boolean }> {
    return apiClient.request('/billing/resubscribe', { method: 'POST' });
  },

  updateBillingProfile(profile: WorkspaceBillingProfile): Promise<WorkspaceBillingProfile> {
    return apiClient.request('/billing/profile', { method: 'PATCH', body: profile });
  },

  listInvoices(): Promise<BillingInvoiceDto[]> {
    return apiClient.request<BillingInvoiceDto[]>('/billing/invoices');
  },

  getInvoiceDetails(invoiceId: string): Promise<InvoicePaymentDetailsResponse> {
    return apiClient.request<InvoicePaymentDetailsResponse>(`/billing/invoices/${invoiceId}`);
  },

  getInvoiceStatus(invoiceId: string): Promise<InvoiceStatusResponse> {
    return apiClient.request<InvoiceStatusResponse>(`/billing/invoices/${invoiceId}/status`);
  },
};
