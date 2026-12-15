import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import * as channelsApi from '@/features/channels/api/channels.api';
import * as settingsApi from '@/features/settings/api/settings.api';
import * as reportsApi from '../api/reports.api';
import { ReportsDashboard } from './ReportsDashboard';

jest.mock('@/features/channels/api/channels.api');
jest.mock('@/features/settings/api/settings.api');
jest.mock('../api/reports.api');

function renderDashboard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ReportsDashboard />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('ReportsDashboard (S3.4)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    useAuthStore.setState({
      user: {
        id: '507f1f77bcf86cd799439011',
        email: 'manager@example.com',
        full_name: 'Manager',
        role: 'manager',
        status: 'active',
        availability: 'online',
        avatar_url: null,
        locale: 'en',
        time_zone: 'UTC',
        two_factor_enabled: false,
      },
      permissions: ['reports:read'],
    });

    jest.mocked(settingsApi.listTeams).mockResolvedValue([]);
    jest.mocked(channelsApi.listChannels).mockResolvedValue([]);
    jest.mocked(reportsApi.getOverviewReport).mockResolvedValue({
      range: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-10T23:59:59.999Z' },
      totals: { created: 12, resolved: 9, closed: 4, open_backlog: 3 },
      by_status: [{ status: 'resolved', count: 9 }],
      by_priority: [{ priority: 'normal', count: 12 }],
      by_channel: [{ channel_type: 'web_chat', count: 12 }],
      by_team: [{ team_id: null, team_name: 'Unassigned', count: 12 }],
      per_day: [{ date: '2026-12-05', created: 12, resolved: 9 }],
    });
    jest.mocked(reportsApi.getCsatReport).mockResolvedValue({
      range: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-10T23:59:59.999Z' },
      summary: { total_responses: 5, average_rating: 4.6, positive_pct: 80 },
      distribution: [
        { rating: 1, count: 0, pct: 0 },
        { rating: 2, count: 0, pct: 0 },
        { rating: 3, count: 1, pct: 20 },
        { rating: 4, count: 1, pct: 20 },
        { rating: 5, count: 3, pct: 60 },
      ],
      recent_comments: [
        {
          id: '507f1f77bcf86cd799439022',
          ticket_id: '507f1f77bcf86cd799439023',
          ticket_code: 'KC-2026-0099',
          agent_id: null,
          agent_name: 'Linh',
          rating: 5,
          comment: 'Helpful and fast!',
          submitted_at: '2026-12-05T10:00:00.000Z',
        },
      ],
    });
    jest.mocked(reportsApi.downloadReportCsv).mockResolvedValue({
      filename: 'kconnect-overview.csv',
      content: 'date,created,resolved\r\n2026-12-05,12,9\r\n',
    });
  });

  it('renders KPI cards, switches to CSAT tab, and triggers CSV export', async () => {
    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('12 created · 9 resolved')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
    await waitFor(() => {
      expect(reportsApi.downloadReportCsv).toHaveBeenCalledWith(
        'overview',
        expect.objectContaining({ from: expect.any(String), to: expect.any(String) }),
      );
    });

    fireEvent.click(screen.getByRole('tab', { name: 'CSAT' }));
    await waitFor(() => {
      expect(screen.getByText('4.6 / 5')).toBeInTheDocument();
      expect(screen.getByText('Helpful and fast!')).toBeInTheDocument();
    });
  });
});
