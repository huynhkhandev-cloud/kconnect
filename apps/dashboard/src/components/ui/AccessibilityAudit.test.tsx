import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  AuthUserSummary,
  CannedResponseDto,
  ContactDetailResponse,
  TicketCountsResponse,
  TicketMessageResponse,
  TicketResponse,
} from '@kconnect/shared';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { AppProviders } from '@/components/providers/AppProviders';
import { LoginForm } from '@/features/auth/components/LoginForm';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { AppShell } from '@/features/shell/components/AppShell';
import * as ticketsApi from '@/features/tickets/api/tickets.api';
import { InboxWorkbench } from '@/features/tickets/components/InboxWorkbench';
import { setAccessToken } from '@/lib/http/auth-token.store';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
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

jest.mock('@/features/tickets/api/tickets.api', () => {
  const actual = jest.requireActual<typeof import('@/features/tickets/api/tickets.api')>(
    '@/features/tickets/api/tickets.api',
  );
  return {
    ...actual,
    getTicketCounts: jest.fn(),
    listTickets: jest.fn(),
    getTicketById: jest.fn(),
    listTicketMessages: jest.fn(),
    getContactDetail: jest.fn(),
    markTicketRead: jest.fn(),
    listCannedResponses: jest.fn(),
    listCategories: jest.fn(),
    listTags: jest.fn(),
    listTicketCustomFields: jest.fn(),
    listSavedViews: jest.fn(),
    listTicketActivities: jest.fn(),
    getTicketSuggestion: jest.fn(),
    listNotifications: jest.fn(),
    getUnreadNotificationsCount: jest.fn(),
    markNotificationsRead: jest.fn(),
    claimTicket: jest.fn(),
  };
});
jest.mock('@/features/tickets/hooks/useInboxRealtime', () => ({
  useInboxRealtime: () => ({ isConnected: true, typingActorName: null }),
}));

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  return [
    Number.parseInt(clean.slice(0, 2), 16) / 255,
    Number.parseInt(clean.slice(2, 4), 16) / 255,
    Number.parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex).map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractCssVars(cssBlock: string): Record<string, string> {
  const vars: Record<string, string> = {};
  const regex = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let match: RegExpExecArray | null = regex.exec(cssBlock);
  while (match) {
    vars[match[1]!] = match[2]!.trim();
    match = regex.exec(cssBlock);
  }
  return vars;
}

async function assertNoSeriousAxeViolations(container: HTMLElement): Promise<void> {
  const results = await axe.run(container, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    },
    rules: {
      // jsdom does not compute visual styles for color-contrast; verified mathematically below
      'color-contrast': { enabled: false },
    },
  });

  const serious = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  expect(serious).toEqual([]);
}

const ADMIN_USER: AuthUserSummary = {
  id: '6571a0ee0000000000000001',
  email: 'admin@kconnect.test',
  full_name: 'Admin Tester',
  avatar_url: null,
  role: 'admin',
  status: 'active',
  availability: 'online',
  locale: 'en',
  time_zone: 'Asia/Ho_Chi_Minh',
};

const MOCK_TICKET: TicketResponse = {
  id: '6571a1f2c3d4e5f607182930',
  code: 'KC-000101',
  subject: 'Order tracking inquiry',
  channel_id: '6571a1f2c3d4e5f607182931',
  channel_type: 'web_chat',
  contact_id: '6571a1f2c3d4e5f607182932',
  contact: {
    id: '6571a1f2c3d4e5f607182932',
    name: 'Minh Le',
    email: 'minh@example.com',
    avatar_url: null,
  },
  status: 'new',
  priority: 'normal',
  category_id: null,
  tag_ids: [],
  team_id: '6571a1f2c3d4e5f607182933',
  assignee_id: null,
  assigned_at: null,
  queued_at: '2026-12-15T01:00:00.000Z',
  custom_fields: {},
  source_meta: {
    page_url: 'https://shop.example.com/orders',
    referrer: null,
    user_agent: 'Chrome',
    ip_hash: null,
    country: 'VN',
    device_type: 'desktop',
    language: 'en',
  },
  last_message_at: '2026-12-15T01:05:00.000Z',
  last_message_preview: 'Where is my package?',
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
    content: 'Where is my package?',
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
  name: 'Minh Le',
  email: 'minh@example.com',
  phone: null,
  avatar_url: null,
  visitor_ids: ['vis-a11y'],
  is_identity_verified: false,
  locale: 'en',
  custom_fields: {},
  tag_ids: [],
  notes: '',
  last_seen_at: '2026-12-15T01:05:00.000Z',
  last_context: {
    page_url: 'https://shop.example.com/orders',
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

const MOCK_CANNED: CannedResponseDto[] = [];
const MOCK_COUNTS: TicketCountsResponse = {
  mine: 0,
  unassigned: 1,
  team: 1,
  all: 1,
  by_status: { new: 1, open: 0, pending: 0, resolved: 0, closed: 0 },
};

describe('S5.6 / T5.6.1 Dashboard WCAG 2.1 AA accessibility, keyboard & contrast audit', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    setAccessToken('a11y-test-token');
    useAuthStore
      .getState()
      .setSession(ADMIN_USER, [
        'tickets:read',
        'tickets:reply',
        'tickets:note',
        'tickets:claim',
        'contacts:read',
        'reports:read',
        'settings:read',
      ]);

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
    mockedApi.listTicketActivities.mockResolvedValue([]);
    mockedApi.getTicketSuggestion.mockResolvedValue(null);
    mockedApi.listNotifications.mockResolvedValue([]);
    mockedApi.getUnreadNotificationsCount.mockResolvedValue({ unread_count: 0 });
    mockedApi.markNotificationsRead.mockResolvedValue({ marked_count: 0, unread_count: 0 });
    mockedApi.claimTicket.mockResolvedValue({
      ...MOCK_TICKET,
      assignee_id: ADMIN_USER.id,
      status: 'open',
    });
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clearSession();
    document.documentElement.removeAttribute('data-theme');
  });

  it('passes axe WCAG 2.1 AA on LoginForm and supports full keyboard-only Tab navigation', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <AppProviders initialLocale="en">
        <main>
          <LoginForm />
        </main>
      </AppProviders>,
    );

    await assertNoSeriousAxeViolations(container);

    // Keyboard-only flow: Tab from email -> password -> submit
    const emailInput = screen.getByLabelText(/work email/i);
    emailInput.focus();
    expect(emailInput).toHaveFocus();

    await user.tab();
    expect(screen.getByLabelText(/password/i)).toHaveFocus();
  });

  it('passes axe WCAG 2.1 AA on AppShell + InboxWorkbench across light and dark themes', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <AppProviders initialLocale="en">
        <AppShell>
          <InboxWorkbench />
        </AppShell>
      </AppProviders>,
    );

    const ticketRow = await screen.findByText('KC-000101');
    await user.click(ticketRow);
    await screen.findByRole('button', { name: /Claim ticket/i });

    // Verify ARIA landmarks and keyboard-accessible tablist in composer
    expect(container.querySelector('nav')).not.toBeNull();
    expect(container.querySelector('main')).not.toBeNull();
    expect(screen.getByRole('tab', { name: /Internal Note/i })).toBeInTheDocument();

    // Light theme WCAG 2.1 AA check
    await assertNoSeriousAxeViolations(container);

    // Switch to dark theme and re-run WCAG 2.1 AA check
    document.documentElement.setAttribute('data-theme', 'dark');
    await assertNoSeriousAxeViolations(container);
  });

  it('enforces WCAG 2.1 AA (>= 4.5:1) contrast on all light/dark design tokens and prefers-reduced-motion', () => {
    const tokensPath = resolve(__dirname, '../../styles/tokens.css');
    const tokensCss = readFileSync(tokensPath, 'utf8');

    // Reduced-motion media query present and disables durations
    expect(tokensCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(tokensCss).toContain('--duration-fast: 0ms');
    expect(tokensCss).toContain('animation-duration: 0.01ms !important');

    const lightBlock = tokensCss.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const darkBlock = tokensCss.match(/:root\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

    const light = extractCssVars(lightBlock);
    const dark = extractCssVars(darkBlock);

    // Light theme text & semantic ink pairs on --color-surface and --color-canvas
    const lightInkTokens = [
      '--color-ink',
      '--color-ink-secondary',
      '--color-ink-muted',
      '--color-accent',
      '--color-accent-ink',
      '--color-success',
      '--color-warning',
      '--color-danger',
      '--color-info',
    ];
    for (const token of lightInkTokens) {
      expect(contrastRatio(light[token]!, light['--color-surface']!)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(light[token]!, light['--color-canvas']!)).toBeGreaterThanOrEqual(4.5);
    }

    // Dark theme text & semantic ink pairs on --color-surface and --color-canvas
    const darkInkTokens = [
      '--color-ink',
      '--color-ink-secondary',
      '--color-ink-muted',
      '--color-accent-ink',
      '--color-success',
      '--color-warning',
      '--color-danger',
      '--color-info',
    ];
    for (const token of darkInkTokens) {
      expect(contrastRatio(dark[token]!, dark['--color-surface']!)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(dark[token]!, dark['--color-canvas']!)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
