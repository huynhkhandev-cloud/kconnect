import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { ToastProvider } from '@/components/ui';
import { SocialChannelsWorkbench } from './SocialChannelsWorkbench';

const mockListAccounts = jest.fn();
const mockListDeliveries = jest.fn();

jest.mock('../api/social-channels.api', () => ({
  SOCIAL_ACCOUNTS_QUERY_KEY: ['social-channels', 'accounts'],
  SOCIAL_DELIVERIES_QUERY_KEY: ['social-channels', 'deliveries'],
  listSocialAccounts: (...args: unknown[]) => mockListAccounts(...args),
  connectOfficialSocialAccount: jest.fn(),
  connectPersonalSocialAccount: jest.fn(),
  disconnectSocialAccount: jest.fn(),
  sendZnsTemplateMessage: jest.fn(),
  listSocialDeliveries: (...args: unknown[]) => mockListDeliveries(...args),
  retrySocialDelivery: jest.fn(),
}));

describe('EPIC-8 SocialChannelsWorkbench', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockListAccounts.mockResolvedValue({
      personal_kill_switch: false,
      items: [
        {
          id: '65f1a2b3c4d5e6f7a8b9c0e1',
          workspace_id: '65f1a2b3c4d5e6f7a8b9c0d0',
          kind: 'facebook_page',
          external_id: 'fb_page_1001',
          display_name: 'Acme Support Page',
          status: 'ok',
          token_expires_at: null,
          token_expiry_alert_level: 'none',
          last_activity_at: null,
          last_error: null,
          is_personal: false,
          risk_consent_version: null,
          risk_consent_accepted_at: null,
          daily_message_cap: null,
          daily_sent_count: 0,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    });
    mockListDeliveries.mockResolvedValue({
      items: [
        {
          id: '65f1a2b3c4d5e6f7a8b9c0e2',
          workspace_id: '65f1a2b3c4d5e6f7a8b9c0d0',
          channel_account_id: '65f1a2b3c4d5e6f7a8b9c0e1',
          ticket_id: null,
          message_id: 'msg-1',
          external_message_id: 'ext-1',
          kind: 'zalo_oa',
          status: 'dead_letter',
          messaging_tag: 'ZALO_ZNS',
          error: 'Upstream 503',
          attempts: 3,
          cost_vnd: 250,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    });
  });

  it('renders official accounts, personal risk notice, delivery log with retry, and passes axe-core a11y', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <SocialChannelsWorkbench />
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Acme Support Page')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Personal Add-On/i }));
    expect(screen.getByText(/High-Risk Unofficial Personal Channel Notice/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /ZNS Templates/i }));
    await waitFor(() => {
      expect(screen.getByText('dead_letter')).toBeInTheDocument();
    });

    const a11y = await axe.run(container);
    expect(a11y.violations).toHaveLength(0);
  });
});
