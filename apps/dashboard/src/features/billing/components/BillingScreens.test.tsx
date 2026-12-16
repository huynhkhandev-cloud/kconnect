import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import PayInvoiceRoutePage from '@/app/(app)/settings/billing/invoices/[id]/pay/page';
import BillingSettingsPage from '@/app/(app)/settings/billing/page';
import { AppProviders } from '@/components/providers/AppProviders';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { BillingStatusBanner } from './BillingStatusBanner';
import { billingApi } from '../api/billing.api';
import { BillingDashboard } from './BillingDashboard';
import { InvoicePaymentPage } from './InvoicePaymentPage';
import { PublicPricingPage } from './PublicPricingPage';

const mockPush = jest.fn();
const mockSocket = {
  on: jest.fn(),
  off: jest.fn(),
};
jest.mock('@/lib/socket/socket.client', () => ({
  connectAgentSocket: () => mockSocket,
  disconnectAgentSocket: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), refresh: jest.fn() }),
  useParams: () => ({ id: '6571a1f2c3d4e5f607180901' }),
  usePathname: () => '/settings/billing',
}));

jest.mock('../api/billing.api', () => {
  const actual = jest.requireActual<typeof import('../api/billing.api')>('../api/billing.api');
  return {
    ...actual,
    billingApi: {
      getPublicPlans: jest.fn(),
      getSubscription: jest.fn(),
      getUsage: jest.fn(),
      startTrial: jest.fn(),
      checkout: jest.fn(),
      checkoutAddOn: jest.fn(),
      scheduleDowngrade: jest.fn(),
      cancelSubscription: jest.fn(),
      resubscribe: jest.fn(),
      updateBillingProfile: jest.fn(),
      listInvoices: jest.fn(),
      getInvoiceDetails: jest.fn(),
      getInvoiceStatus: jest.fn(),
    },
  };
});

const mockedBillingApi = billingApi as jest.Mocked<typeof billingApi>;

function renderWithProviders(ui: React.ReactElement, locale: 'vi' | 'en' = 'en') {
  return render(<AppProviders initialLocale={locale}>{ui}</AppProviders>);
}

const SAMPLE_CATALOG = {
  plans: [
    {
      id: '6571a1f2c3d4e5f607180001',
      code: 'free',
      name: 'Free',
      description: 'Permanent free tier',
      status: 'active' as const,
      visibility: 'public' as const,
      trial_days: 0,
      is_default_plan: true,
      sort: 10,
      entitlements: { seats: 2, tickets_per_month: 100, email_channel: false, api_access: false },
      prices: [
        {
          id: '6571a1f2c3d4e5f607180101',
          plan_id: '6571a1f2c3d4e5f607180001',
          interval: 'month' as const,
          currency: 'VND' as const,
          amount: 0,
          is_active: true,
          created_at: '2026-12-01T00:00:00.000Z',
        },
      ],
      version: 1,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
    {
      id: '6571a1f2c3d4e5f607180002',
      code: 'starter',
      name: 'Starter',
      description: 'Growing support teams',
      status: 'active' as const,
      visibility: 'public' as const,
      trial_days: 14,
      is_default_plan: false,
      sort: 20,
      entitlements: { seats: 5, tickets_per_month: 500, email_channel: false, api_access: false },
      prices: [
        {
          id: '6571a1f2c3d4e5f607180102',
          plan_id: '6571a1f2c3d4e5f607180002',
          interval: 'month' as const,
          currency: 'VND' as const,
          amount: 299000,
          is_active: true,
          created_at: '2026-12-01T00:00:00.000Z',
        },
      ],
      version: 1,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
  ],
  features: [
    {
      id: '6571a1f2c3d4e5f607180201',
      key: 'seats',
      type: 'gauge' as const,
      unit: 'agents',
      description: 'Active agents',
      default_value: 2,
      allowed_values: null,
      bucket_key: null,
      overage_policy: 'block' as const,
      is_public: true,
      sort: 10,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
      version: 1,
    },
  ],
  add_on_packs: [
    {
      id: '6571a1f2c3d4e5f607180301',
      code: 'addon_tickets_1000',
      name: '+1,000 Tickets Pack',
      description: 'Extra 1,000 ticket units',
      bucket_key: 'tickets',
      quantity: 1000,
      price_amount: 199000,
      currency: 'VND' as const,
      validity_days: 90,
      is_active: true,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
  ],
};

describe('S6.9 BillingDashboard, InvoicePaymentPage & PublicPricingPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedBillingApi.getPublicPlans.mockResolvedValue(SAMPLE_CATALOG);
    mockedBillingApi.getSubscription.mockResolvedValue({
      subscription: {
        id: '6571a1f2c3d4e5f607180401',
        workspace_id: '6571a1f2c3d4e5f607180501',
        plan_id: '6571a1f2c3d4e5f607180001',
        plan_code: 'free',
        plan_name: 'Free',
        plan_version: 1,
        is_default_plan: true,
        interval: 'month',
        status: 'active',
        current_period_start: '2026-12-01T00:00:00.000Z',
        current_period_end: null,
        trial_ends_at: null,
        trial_used: false,
        cancel_at_period_end: false,
        cancelled_at: null,
        grace_ends_at: null,
        dunning_step: 0,
        pending_change: null,
      },
      credit_balance: 50000,
      billing_profile: { company_name: 'Acme VN', tax_code: '0101234567' },
      sepay_enabled: true,
    });
    mockedBillingApi.getUsage.mockResolvedValue({
      workspace_id: '6571a1f2c3d4e5f607180501',
      plan_id: '6571a1f2c3d4e5f607180001',
      plan_code: 'free',
      plan_name: 'Free',
      plan_version: 1,
      subscription_status: 'active',
      is_restricted: false,
      current_period_start: '2026-12-01T00:00:00.000Z',
      current_period_end: null,
      gauges: [
        { feature: 'seats', unit: 'agents', current: 1, limit: 2, unlimited: false, percent: 50 },
      ],
      meters: [
        {
          feature: 'tickets_per_month',
          bucket_key: 'tickets',
          unit: 'tickets',
          overage_policy: 'block',
          granted: 100,
          used: 45,
          remaining: 55,
          unlimited: false,
          percent: 45,
          resets_at: '2027-01-01T00:00:00.000Z',
          buckets: [],
        },
      ],
      entitlements: { seats: 2, tickets_per_month: 100 },
    });
    mockedBillingApi.listInvoices.mockResolvedValue([
      {
        id: '6571a1f2c3d4e5f607180901',
        workspace_id: '6571a1f2c3d4e5f607180501',
        number: 'INV-202612-000001',
        kind: 'subscription',
        interval: 'month',
        period_start: '2026-12-15T00:00:00.000Z',
        period_end: '2027-01-15T00:00:00.000Z',
        lines: [],
        subtotal: 299000,
        discount_total: 0,
        credit_applied: 0,
        tax_total: 0,
        total: 299000,
        currency: 'VND',
        amount_paid: 0,
        amount_remaining: 299000,
        overpaid_amount: 0,
        status: 'open',
        payment_code: 'KC7F3K9QXA',
        payment_method: 'sepay_bank_transfer',
        due_at: '2026-12-18T00:00:00.000Z',
        expires_at: '2026-12-18T00:00:00.000Z',
        paid_at: null,
        is_late_payment: false,
        billing_snapshot: {
          company_name: 'Acme VN',
          tax_code: null,
          address: null,
          invoice_email: null,
        },
        created_at: '2026-12-15T00:00:00.000Z',
      },
    ]);
  });

  it.each(['agent', 'manager', undefined] as const)(
    'keeps private billing calls out of the %s workspace even for a legacy admin',
    (role) => {
      useAuthStore.getState().setSession(
        {
          id: '6571a1f2c3d4e5f607180502',
          active_workspace_id: '6571a1f2c3d4e5f607180501',
          workspace_role: role,
          role: 'admin',
          email: 'member@example.test',
          full_name: 'Workspace Member',
          status: 'active',
          availability: 'online',
          locale: 'en',
          time_zone: 'UTC',
          avatar_url: null,
        },
        ['settings:write'],
      );
      const view = renderWithProviders(
        <>
          <BillingSettingsPage />
          <PayInvoiceRoutePage />
        </>,
      );
      try {
        expect(screen.getAllByText(/Only workspace owners and administrators/)).toHaveLength(2);
        expect(mockedBillingApi.getSubscription).not.toHaveBeenCalled();
        expect(mockedBillingApi.listInvoices).not.toHaveBeenCalled();
        expect(mockedBillingApi.getInvoiceDetails).not.toHaveBeenCalled();
        expect(mockedBillingApi.getInvoiceStatus).not.toHaveBeenCalled();
      } finally {
        view.unmount();
        useAuthStore.getState().clearSession();
      }
    },
  );

  it.each(['owner', 'admin'] as const)(
    'permits the workspace %s to access billing with a legacy agent role',
    async (role) => {
      useAuthStore.getState().setSession(
        {
          id: '6571a1f2c3d4e5f607180502',
          active_workspace_id: '6571a1f2c3d4e5f607180501',
          workspace_role: role,
          role: 'agent',
          email: 'member@example.test',
          full_name: 'Workspace Member',
          status: 'active',
          availability: 'online',
          locale: 'vi',
          time_zone: 'Asia/Ho_Chi_Minh',
          avatar_url: null,
        },
        ['settings:write'],
      );
      const view = renderWithProviders(<BillingSettingsPage />, 'vi');
      try {
        expect(
          await screen.findByRole('heading', { name: 'Gói dịch vụ và thanh toán' }),
        ).toBeInTheDocument();
        expect(await screen.findByText('INV-202612-000001')).toBeInTheDocument();
        expect(screen.getByText(/Đặt lại vào/)).toBeInTheDocument();
        expect(screen.getByRole('progressbar', { name: 'Phiếu hỗ trợ' })).toBeInTheDocument();
        expect(screen.getByRole('rowheader', { name: 'Thành viên' })).toBeInTheDocument();
        expect(screen.getByText('Growing support teams')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Thanh toán qua VietQR' })).toHaveAttribute(
          'href',
          '/settings/billing/invoices/6571a1f2c3d4e5f607180901/pay',
        );
      } finally {
        view.unmount();
        useAuthStore.getState().clearSession();
      }
    },
  );

  it('renders BillingDashboard with meters, plans, invoices, checkout CTA and passes axe WCAG 2.1 AA', async () => {
    mockedBillingApi.checkout.mockResolvedValue({
      invoice: {
        id: '6571a1f2c3d4e5f607180902',
        workspace_id: '6571a1f2c3d4e5f607180501',
        number: 'INV-202612-000002',
        kind: 'subscription',
        interval: 'month',
        period_start: '2026-12-15T00:00:00.000Z',
        period_end: '2027-01-15T00:00:00.000Z',
        lines: [],
        subtotal: 299000,
        discount_total: 0,
        credit_applied: 0,
        tax_total: 0,
        total: 299000,
        currency: 'VND',
        amount_paid: 0,
        amount_remaining: 299000,
        overpaid_amount: 0,
        status: 'open',
        payment_code: 'KC8G4L2RXB',
        payment_method: 'sepay_bank_transfer',
        due_at: '2026-12-18T00:00:00.000Z',
        expires_at: '2026-12-18T00:00:00.000Z',
        paid_at: null,
        is_late_payment: false,
        billing_snapshot: {
          company_name: null,
          tax_code: null,
          address: null,
          invoice_email: null,
        },
        created_at: '2026-12-15T00:00:00.000Z',
      },
      sepay_enabled: true,
      qr_url:
        'https://qr.sepay.vn/img?acc=0123499999&bank=Vietcombank&amount=299000&des=KC8G4L2RXB',
      bank_details: {
        bank_code: 'Vietcombank',
        account_number: '0123499999',
        account_name: 'KCONNECT JSC',
        amount: 299000,
        content: 'KC8G4L2RXB',
      },
    });

    const { container } = renderWithProviders(<BillingDashboard />);

    expect(await screen.findByText('Billing & Subscription')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Billing and refunds/i })).toHaveAttribute(
      'href',
      '/legal/en/billing',
    );
    expect(await screen.findByText('INV-202612-000001')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Tickets' })).toHaveAttribute(
      'aria-valuenow',
      '45',
    );

    fireEvent.click(screen.getByRole('button', { name: /Upgrade to Starter/i }));
    await waitFor(() => {
      expect(mockedBillingApi.checkout).toHaveBeenCalledWith({
        plan_code: 'starter',
        interval: 'month',
      });
      expect(mockPush).toHaveBeenCalledWith(
        '/settings/billing/invoices/6571a1f2c3d4e5f607180902/pay',
      );
    });

    const a11y = await axe.run(container);
    expect(a11y.violations).toHaveLength(0);
  });

  it('renders the invoice QR, accessible transfer fields and expiry countdown', async () => {
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
    mockedBillingApi.getInvoiceDetails.mockResolvedValue({
      invoice: {
        id: '6571a1f2c3d4e5f607180901',
        workspace_id: '6571a1f2c3d4e5f607180501',
        number: 'INV-202612-000001',
        kind: 'subscription',
        interval: 'month',
        period_start: null,
        period_end: null,
        lines: [],
        subtotal: 299000,
        discount_total: 0,
        credit_applied: 0,
        tax_total: 0,
        total: 299000,
        currency: 'VND',
        amount_paid: 0,
        amount_remaining: 299000,
        overpaid_amount: 0,
        status: 'open',
        payment_code: 'KC7F3K9QXA',
        payment_method: 'sepay_bank_transfer',
        due_at: '2026-12-18T00:00:00.000Z',
        expires_at: expiresAt,
        paid_at: null,
        is_late_payment: false,
        billing_snapshot: {
          company_name: null,
          tax_code: null,
          address: null,
          invoice_email: null,
        },
        created_at: '2026-12-15T00:00:00.000Z',
      },
      sepay_enabled: true,
      qr_url:
        'https://qr.sepay.vn/img?acc=0123499999&bank=Vietcombank&amount=299000&des=KC7F3K9QXA',
      bank_details: {
        bank_code: 'Vietcombank',
        account_number: '0123499999',
        account_name: 'KCONNECT JSC',
        amount: 299000,
        content: 'KC7F3K9QXA',
      },
    });
    mockedBillingApi.getInvoiceStatus.mockResolvedValue({
      id: '6571a1f2c3d4e5f607180901',
      number: 'INV-202612-000001',
      status: 'open',
      total: 299000,
      amount_paid: 0,
      amount_remaining: 299000,
      paid_at: null,
      expires_at: expiresAt,
    });

    const { container } = renderWithProviders(
      <InvoicePaymentPage invoiceId="6571a1f2c3d4e5f607180901" />,
    );
    expect(
      await screen.findByText(/Pay Invoice INV-202612-000001 via VietQR/i),
    ).toBeInTheDocument();
    expect(screen.getByAltText(/KC7F3K9QXA/)).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('Expires in');
    for (const slug of ['terms', 'privacy', 'billing']) {
      expect(container.querySelector(`a[href="/legal/en/${slug}"]`)).toHaveAttribute(
        'target',
        '_blank',
      );
    }
    const payA11y = await axe.run(container);
    expect(payA11y.violations).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Copy Transfer content' })).toBeEnabled();
  });

  it('removes an obsolete QR before showing a partially paid invoice and stops at paid', async () => {
    const [invoice] = await mockedBillingApi.listInvoices();
    if (!invoice) throw new Error('Missing invoice fixture');
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
    const open = { ...invoice, expires_at: expiresAt };
    const bank = {
      bank_code: 'Vietcombank',
      account_number: '0123499999',
      account_name: 'KCONNECT JSC',
      content: open.payment_code,
    };
    const partial = { ...open, amount_paid: 100_000, amount_remaining: 199_000 };
    let finishUpdate!: (details: Awaited<ReturnType<typeof billingApi.getInvoiceDetails>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof billingApi.getInvoiceDetails>>>(
      (resolve) => {
        finishUpdate = resolve;
      },
    );
    mockedBillingApi.getInvoiceDetails
      .mockResolvedValueOnce({
        invoice: open,
        sepay_enabled: true,
        qr_url: 'https://qr.sepay.vn/img?amount=299000',
        bank_details: { ...bank, amount: 299_000 },
      })
      .mockReturnValueOnce(pending);
    mockedBillingApi.getInvoiceStatus.mockResolvedValue(partial);
    jest.useFakeTimers();
    const view = renderWithProviders(<InvoicePaymentPage invoiceId={open.id} />);
    try {
      expect(await screen.findByText('Updating payment details…')).toBeInTheDocument();
      expect(screen.queryByRole('img')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Copy Exact amount/ })).not.toBeInTheDocument();
      await act(async () => {
        finishUpdate({
          invoice: partial,
          sepay_enabled: true,
          qr_url: 'https://qr.sepay.vn/img?amount=199000',
          bank_details: { ...bank, amount: 199_000 },
        });
        await pending;
      });
      expect(await screen.findByRole('img')).toHaveAttribute(
        'src',
        'https://qr.sepay.vn/img?amount=199000',
      );
      const paid = {
        ...open,
        status: 'paid' as const,
        amount_paid: open.total,
        amount_remaining: 0,
        paid_at: new Date().toISOString(),
      };
      mockedBillingApi.getInvoiceStatus.mockResolvedValue(paid);
      mockedBillingApi.getInvoiceDetails.mockResolvedValue({
        invoice: paid,
        sepay_enabled: true,
        qr_url: null,
        bank_details: null,
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });
      expect(await screen.findByRole('heading', { name: 'Payment confirmed' })).toBeInTheDocument();
      expect(screen.queryByRole('img')).not.toBeInTheDocument();
      expect(screen.queryByRole('timer')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('refreshes only the active workspace when entitlements change', async () => {
    const workspaceId = '6571a1f2c3d4e5f607180501';
    useAuthStore.getState().setSession(
      {
        id: '6571a1f2c3d4e5f607180502',
        active_workspace_id: workspaceId,
        workspace_role: 'agent',
        role: 'agent',
        email: 'agent@example.test',
        full_name: 'Test Agent',
        status: 'active',
        availability: 'online',
        locale: 'en',
        time_zone: 'UTC',
        avatar_url: null,
      },
      [],
    );
    const usage = await mockedBillingApi.getUsage();
    mockedBillingApi.getUsage.mockClear();
    const banner = renderWithProviders(<BillingStatusBanner />);
    try {
      await waitFor(() => expect(mockedBillingApi.getUsage).toHaveBeenCalledTimes(1));
      const listener = mockSocket.on.mock.calls.find(([name]) => name === 'entitlements.updated');
      expect(listener).toBeDefined();
      const notify = listener?.[1] as (event: { workspace_id: string }) => void;
      act(() => notify({ workspace_id: '6571a1f2c3d4e5f607180599' }));
      expect(mockedBillingApi.getUsage).toHaveBeenCalledTimes(1);
      mockedBillingApi.getUsage.mockResolvedValue({ ...usage, subscription_status: 'past_due' });
      act(() => notify({ workspace_id: workspaceId }));
      expect(await screen.findByRole('alert')).toHaveTextContent('overdue');
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      mockedBillingApi.getUsage.mockResolvedValue({ ...usage, is_restricted: true });
      act(() => notify({ workspace_id: workspaceId }));
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('read-only'));
    } finally {
      banner.unmount();
      useAuthStore.getState().clearSession();
    }
  });

  it('shows current prices and exposes the selected interval to assistive technology', async () => {
    const pricing = renderWithProviders(<PublicPricingPage />, 'vi');
    expect(await pricing.findByRole('heading', { name: 'Starter' })).toBeInTheDocument();
    expect(pricing.getByRole('columnheader', { name: 'Starter' })).toBeInTheDocument();
    expect(pricing.getByRole('button', { name: 'Hàng tháng', pressed: true })).toBeInTheDocument();
    fireEvent.click(pricing.getByRole('button', { name: 'Hàng năm' }));
    expect(pricing.getByRole('button', { name: 'Hàng năm', pressed: true })).toBeInTheDocument();
    expect((await axe.run(pricing.container)).violations).toHaveLength(0);
  });

  it('replaces cached prices and removes plans withdrawn from the public catalog', async () => {
    jest.useFakeTimers();
    const pricing = renderWithProviders(<PublicPricingPage />);
    try {
      expect(await screen.findByRole('heading', { name: 'Starter' })).toBeInTheDocument();
      expect(screen.getByText(/299\.000/)).toBeInTheDocument();
      const revised = {
        ...SAMPLE_CATALOG,
        plans: SAMPLE_CATALOG.plans.map((plan) => ({
          ...plan,
          prices: plan.prices.map((price) =>
            plan.code === 'starter' ? { ...price, amount: 319_000 } : price,
          ),
        })),
      };
      mockedBillingApi.getPublicPlans.mockResolvedValueOnce(revised).mockResolvedValue({
        ...revised,
        plans: revised.plans.filter((plan) => plan.code !== 'starter'),
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });
      expect(await screen.findByText(/319\.000/)).toBeInTheDocument();
      expect(screen.queryByText(/299\.000/)).not.toBeInTheDocument();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });
      await waitFor(() => expect(screen.queryByText(/319\.000/)).not.toBeInTheDocument());
      expect(screen.queryByRole('heading', { name: 'Starter' })).not.toBeInTheDocument();
      expect(screen.queryByRole('columnheader', { name: 'Starter' })).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Free' })).toBeInTheDocument();
    } finally {
      pricing.unmount();
      jest.useRealTimers();
    }
  });
});
