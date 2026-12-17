import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { ToastProvider } from '@/components/ui';
import { CampaignsWorkbench } from './CampaignsWorkbench';

const mockListCampaigns = jest.fn();
const mockListTemplates = jest.fn();
const mockListDomains = jest.fn();
const mockListSegments = jest.fn();

jest.mock('../api/campaigns.api', () => ({
  CAMPAIGNS_QUERY_KEY: ['campaigns', 'list'],
  TEMPLATES_QUERY_KEY: ['campaigns', 'templates'],
  SENDING_DOMAINS_QUERY_KEY: ['campaigns', 'domains'],
  listCampaigns: (...args: unknown[]) => mockListCampaigns(...args),
  createCampaign: jest.fn(),
  sendCampaignNow: jest.fn(),
  listTemplates: (...args: unknown[]) => mockListTemplates(...args),
  createTemplate: jest.fn(),
  listSendingDomains: (...args: unknown[]) => mockListDomains(...args),
  createSendingDomain: jest.fn(),
  verifySendingDomain: jest.fn(),
}));

jest.mock('@/features/cdp/api/cdp.api', () => ({
  listCdpSegments: (...args: unknown[]) => mockListSegments(...args),
}));

describe('EPIC-10 CampaignsWorkbench', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockListCampaigns.mockResolvedValue({
      items: [
        {
          id: '65f1a2b3c4d5e6f7a8b9c101',
          name: 'Year-End Sale',
          channel: 'email',
          status: 'completed',
          totals: {
            targeted: 100,
            eligible: 95,
            sent: 95,
            delivered: 94,
            opened: 42,
            unsubscribed: 1,
            cost_vnd: 1425,
          },
        },
      ],
    });
    mockListTemplates.mockResolvedValue({
      items: [
        {
          id: '65f1a2b3c4d5e6f7a8b9c102',
          name: 'Promo Template',
          channel: 'email',
          subject: 'Special Offer',
        },
      ],
    });
    mockListDomains.mockResolvedValue({
      items: [{ id: '65f1a2b3c4d5e6f7a8b9c103', domain: 'mail.acme.vn', verified: true }],
    });
    mockListSegments.mockResolvedValue({
      items: [
        {
          id: '65f1a2b3c4d5e6f7a8b9c104',
          name: 'VIP',
          mode: 'dynamic',
          match: 'all',
          lastCount: 10,
        },
      ],
    });
  });

  it('renders campaigns, templates, verified sending domains, and passes axe-core WCAG 2.1 AA', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <CampaignsWorkbench />
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Year-End Sale')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Email & Message Templates/i }));
    await waitFor(() => {
      expect(screen.getByText('Promo Template')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Sending Domains/i }));
    await waitFor(() => {
      expect(screen.getByText('mail.acme.vn')).toBeInTheDocument();
    });

    const a11y = await axe.run(container);
    expect(a11y.violations).toHaveLength(0);
  });
});
