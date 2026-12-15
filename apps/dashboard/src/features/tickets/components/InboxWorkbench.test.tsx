import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  CannedResponseDto,
  ContactDetailResponse,
  TicketCountsResponse,
  TicketMessageResponse,
  TicketResponse,
} from '@kconnect/shared';
import { AppProviders } from '@/components/providers/AppProviders';
import { useAuthStore } from '@/features/auth/store/auth.store';
import * as ticketsApi from '../api/tickets.api';
import { InboxWorkbench } from './InboxWorkbench';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/inbox',
}));

jest.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 86,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        start: index * 86,
        size: 86,
        key: index,
      })),
  }),
}));

jest.mock('../api/tickets.api');
jest.mock('../hooks/useInboxRealtime', () => ({
  useInboxRealtime: () => ({ isConnected: true, typingActorName: null }),
}));

const MOCK_TICKET: TicketResponse = {
  id: '6571a1f2c3d4e5f607182930',
  code: 'KC-000042',
  subject: 'Cannot complete payment',
  channel_id: '6571a1f2c3d4e5f607182931',
  channel_type: 'web_chat',
  contact_id: '6571a1f2c3d4e5f607182932',
  contact: {
    id: '6571a1f2c3d4e5f607182932',
    name: 'An Nguyen',
    email: 'an@example.com',
    avatar_url: null,
  },
  status: 'new',
  priority: 'high',
  category_id: null,
  tag_ids: [],
  team_id: '6571a1f2c3d4e5f607182933',
  assignee_id: null,
  assigned_at: null,
  queued_at: '2026-12-15T01:00:00.000Z',
  custom_fields: {},
  source_meta: {
    page_url: 'https://shop.example.com/checkout',
    referrer: null,
    user_agent: 'Chrome',
    ip_hash: null,
    country: 'VN',
    device_type: 'desktop',
    language: 'vi',
  },
  last_message_at: '2026-12-15T01:05:00.000Z',
  last_message_preview: 'My card was declined twice',
  last_message_sender_type: 'contact',
  last_customer_message_at: '2026-12-15T01:05:00.000Z',
  message_count: 1,
  unread_agent_count: 1,
  unread_contact_count: 0,
  first_response_at: null,
  resolved_at: null,
  closed_at: null,
  sla: {
    policy_id: null,
    first_response_due_at: null,
    resolution_due_at: null,
    status: 'none',
    paused_at: null,
    paused_total_ms: 0,
    next_check_at: null,
  },
  merged_into_ticket_id: null,
  related_ticket_id: null,
  created_at: '2026-12-15T01:00:00.000Z',
  updated_at: '2026-12-15T01:05:00.000Z',
  version: 1,
};

const MOCK_MESSAGES: TicketMessageResponse[] = [
  {
    id: '6571a1f2c3d4e5f607182940',
    ticket_id: MOCK_TICKET.id,
    sender_type: 'contact',
    sender_id: MOCK_TICKET.contact_id,
    type: 'text',
    content: 'My card was declined twice',
    is_internal: false,
    mention_user_ids: [],
    attachment_ids: [],
    client_message_id: null,
    delivery_status: 'sent',
    delivered_at: null,
    read_at: null,
    edited_at: null,
    created_at: '2026-12-15T01:05:00.000Z',
    updated_at: '2026-12-15T01:05:00.000Z',
  },
];

const MOCK_CONTACT: ContactDetailResponse = {
  id: MOCK_TICKET.contact_id,
  external_id: null,
  name: 'An Nguyen',
  email: 'an@example.com',
  phone: null,
  avatar_url: null,
  visitor_ids: ['vis-1'],
  is_identity_verified: true,
  locale: 'vi',
  custom_fields: {},
  tag_ids: [],
  notes: 'VIP customer',
  last_seen_at: '2026-12-15T01:05:00.000Z',
  last_context: {
    page_url: 'https://shop.example.com/checkout',
    referrer: null,
    user_agent: 'Chrome',
    ip_hash: null,
    country: 'VN',
    device_type: 'desktop',
  },
  ticket_count: 1,
  last_agent_id: null,
  is_blocked: false,
  created_at: '2026-12-15T01:00:00.000Z',
  updated_at: '2026-12-15T01:05:00.000Z',
  recent_tickets: [],
};

const MOCK_CANNED: CannedResponseDto[] = [
  {
    id: '6571a1f2c3d4e5f607182950',
    shortcut: 'hi',
    title: 'Greeting',
    content: 'Hello {{contact.name}}, I am {{agent.name}} on {{ticket.code}}.',
    scope: 'global',
    team_id: null,
    owner_id: null,
    is_active: true,
    created_at: '2026-12-15T01:00:00.000Z',
    updated_at: '2026-12-15T01:00:00.000Z',
  },
];

const MOCK_COUNTS: TicketCountsResponse = {
  mine: 0,
  unassigned: 1,
  team: 1,
  all: 1,
  by_status: { new: 1, open: 0, pending: 0, resolved: 0, closed: 0 },
};

describe('FR-TKT-007 & FR-TKT-008 / S1.9 InboxWorkbench component tests', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: '6571a1f2c3d4e5f607182999',
        email: 'linh@kconnect.dev',
        full_name: 'Linh Tran',
        avatar_url: null,
        role: 'agent',
        status: 'active',
        availability: 'online',
        locale: 'en',
        time_zone: 'Asia/Ho_Chi_Minh',
      },
      permissions: ['tickets:read', 'tickets:reply', 'tickets:note', 'tickets:claim'],
      isHydrated: true,
    });

    const mockedApi = jest.mocked(ticketsApi);
    mockedApi.getTicketCounts.mockResolvedValue(MOCK_COUNTS);
    mockedApi.listTickets.mockResolvedValue([MOCK_TICKET]);
    mockedApi.getTicketById.mockResolvedValue(MOCK_TICKET);
    mockedApi.listTicketMessages.mockResolvedValue(MOCK_MESSAGES);
    mockedApi.getContactDetail.mockResolvedValue(MOCK_CONTACT);
    mockedApi.markTicketRead.mockResolvedValue(undefined);
    mockedApi.listCannedResponses.mockResolvedValue(MOCK_CANNED);
    mockedApi.listCategories.mockResolvedValue([]);
    mockedApi.listTags.mockResolvedValue([]);
    mockedApi.listTicketCustomFields.mockResolvedValue([]);
    mockedApi.listSavedViews.mockResolvedValue([]);
    mockedApi.listTicketActivities.mockResolvedValue([
      {
        id: '6571a1f2c3d4e5f607182977',
        ticket_id: MOCK_TICKET.id,
        type: 'escalated',
        actor_type: 'automation',
        actor_id: null,
        payload: { level: 1, reason: 'SLA at-risk threshold reached (Level 1 escalation)' },
        created_at: '2026-12-15T01:06:00.000Z',
      },
    ]);
    mockedApi.getTicketSuggestion.mockResolvedValue({
      id: '6571a1f2c3d4e5f607182988',
      ticket_id: MOCK_TICKET.id,
      provider: 'keyword',
      status: 'pending',
      suggested_category_id: '6571a1f2c3d4e5f607182989',
      suggested_category_name: 'Billing',
      suggested_priority: 'high',
      sentiment: 'negative',
      language: 'en',
      confidence: 0.86,
      rationale: 'Matched billing keywords',
      auto_applied: false,
      created_at: '2026-12-15T01:05:00.000Z',
      updated_at: '2026-12-15T01:05:00.000Z',
    });
    mockedApi.claimTicket.mockResolvedValue({
      ...MOCK_TICKET,
      assignee_id: '6571a1f2c3d4e5f607182999',
      status: 'open',
    });
    mockedApi.sendTicketMessage.mockResolvedValue(MOCK_MESSAGES[0]!);
  });

  it('renders views & counts, opens ticket, shows Claim banner, expands /canned response with variable substitution, and switches to Internal Note', async () => {
    const user = userEvent.setup();
    render(
      <AppProviders initialLocale="en">
        <InboxWorkbench />
      </AppProviders>,
    );

    // Queue item loads and is clickable
    const ticketRow = await screen.findByText('KC-000042');
    await user.click(ticketRow);

    // Claim banner appears for unassigned ticket
    const claimBtn = await screen.findByRole('button', { name: /Claim ticket/i });
    expect(claimBtn).toBeInTheDocument();
    await user.click(claimBtn);
    await waitFor(() => expect(ticketsApi.claimTicket).toHaveBeenCalledWith(MOCK_TICKET.id));

    // Type `/hi` in composer -> opens canned response popup -> clicking substitutes variables
    const composer = screen.getByPlaceholderText(/Reply to customer/i);
    await user.type(composer, '/hi');
    const cannedOption = await screen.findByRole('option', { name: /\/hi/i });
    await user.click(cannedOption);

    expect(composer).toHaveValue('Hello An Nguyen, I am Linh Tran on KC-000042.');

    // Switch to Internal Note tab
    const noteTab = screen.getByRole('tab', { name: /Internal Note/i });
    await user.click(noteTab);
    expect(screen.getByRole('button', { name: /Add Note/i })).toBeInTheDocument();
  });
});
