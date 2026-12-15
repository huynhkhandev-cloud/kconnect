import type { AuthUserSummary, Permission } from '@kconnect/shared';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppProviders } from '@/components/providers/AppProviders';
import { Can } from '@/features/auth/components/Can';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { setAccessToken } from '@/lib/http/auth-token.store';
import { AppShell, filterVisibleNavItems } from './AppShell';

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: jest.fn(),
    push: jest.fn(),
  }),
  usePathname: () => '/inbox',
}));

function makeUser(role: AuthUserSummary['role']): AuthUserSummary {
  return {
    id: '6571a0ee0000000000000001',
    email: `${role}@kconnect.test`,
    full_name: `Test ${role}`,
    avatar_url: null,
    role,
    status: 'active',
    availability: 'online',
    locale: 'vi',
    time_zone: 'Asia/Ho_Chi_Minh',
  };
}

describe('NFR-UX-004 / T0.8.5 App shell, role-aware navigation and i18n', () => {
  beforeEach(() => {
    setAccessToken('test-token-in-memory');
    document.cookie = 'kc_locale=; Path=/; Max-Age=0';
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clearSession();
  });

  it('filters navigation items strictly by role permissions', () => {
    const agentPerms: Permission[] = [
      'tickets:read',
      'tickets:reply',
      'tickets:note',
      'tickets:claim',
      'contacts:read',
      'contacts:write',
    ];
    const leadPerms: Permission[] = [...agentPerms, 'reports:read_team', 'tickets:assign'];
    const managerPerms: Permission[] = [...leadPerms, 'reports:read', 'settings:read'];
    const adminPerms: Permission[] = [
      ...managerPerms,
      'settings:write',
      'users:manage',
      'audit:read',
    ];

    expect(filterVisibleNavItems(agentPerms).map((i) => i.labelKey)).toEqual(['inbox', 'contacts']);
    expect(filterVisibleNavItems(leadPerms).map((i) => i.labelKey)).toEqual([
      'inbox',
      'contacts',
      'reports',
    ]);
    expect(filterVisibleNavItems(managerPerms).map((i) => i.labelKey)).toEqual([
      'inbox',
      'contacts',
      'live',
      'reports',
      'settings',
    ]);
    expect(filterVisibleNavItems(adminPerms).map((i) => i.labelKey)).toEqual([
      'inbox',
      'contacts',
      'live',
      'reports',
      'settings',
    ]);
  });

  it('renders role-aware navigation and switches live between Vietnamese and English', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setSession(makeUser('agent'), ['tickets:read', 'contacts:read']);

    render(
      <AppProviders initialLocale="vi">
        <AppShell>
          <Can permission="users:manage" fallback={<p>Agent restricted</p>}>
            <p>Admin panel</p>
          </Can>
        </AppShell>
      </AppProviders>,
    );

    // Vietnamese defaults for agent
    expect(screen.getByRole('link', { name: 'Hộp thư' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Khách hàng' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Báo cáo' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Cài đặt' })).not.toBeInTheDocument();
    expect(screen.getByText('Agent restricted')).toBeInTheDocument();
    expect(screen.queryByText('Admin panel')).not.toBeInTheDocument();

    // Toggle language from VI -> EN
    const langBtn = screen.getByRole('button', { name: /EN/i });
    await user.click(langBtn);

    expect(screen.getByRole('link', { name: 'Inbox' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Contacts' })).toBeInTheDocument();
  });
});
