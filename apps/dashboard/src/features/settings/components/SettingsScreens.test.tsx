import { render, screen } from '@testing-library/react';
import { AppProviders } from '@/components/providers/AppProviders';
import { useAuthStore } from '@/features/auth/store/auth.store';
import * as settingsApi from '../api/settings.api';
import { AuditLogViewer } from './AuditLogViewer';
import { BusinessHoursManager } from './BusinessHoursManager';
import { ClassificationManager } from './ClassificationManager';
import { UsersManager } from './UsersManager';

jest.mock('../api/settings.api');
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/settings/audit',
}));

describe('FR-ADM-001 & E2E-08 / S1.13 Admin Settings role-gating tests', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    const mockedApi = jest.mocked(settingsApi);
    mockedApi.listAuditLogs.mockResolvedValue([
      {
        id: '6571a1f2c3d4e5f607182901',
        actor_type: 'user',
        actor_id: '6571a1f2c3d4e5f607182999',
        action: 'user.role_changed',
        entity_type: 'user',
        entity_id: '6571a1f2c3d4e5f607182902',
        changes: { before: { role: 'agent' }, after: { role: 'manager' } },
        ip: '127.0.0.1',
        user_agent: 'Chrome',
        request_id: 'req-1',
        created_at: '2026-12-15T01:00:00.000Z',
      },
    ]);
    mockedApi.listUsers.mockResolvedValue([]);
    mockedApi.listBusinessHours.mockResolvedValue([]);
    mockedApi.listCategories.mockResolvedValue([
      {
        id: '6571a1f2c3d4e5f607182910',
        name: 'Billing',
        slug: 'billing',
        parent_id: null,
        depth: 1,
        default_team_id: null,
        position: 0,
        is_active: true,
        created_at: '2026-12-15T01:00:00.000Z',
        updated_at: '2026-12-15T01:00:00.000Z',
      },
    ]);
    mockedApi.listTeams.mockResolvedValue([]);
    mockedApi.listTags.mockResolvedValue([]);
    mockedApi.listCustomFields.mockResolvedValue([]);
  });

  it('denies regular agents access to AuditLogViewer, UsersManager, and BusinessHoursManager', () => {
    useAuthStore.setState({
      user: {
        id: '6571a1f2c3d4e5f607182998',
        email: 'agent@kconnect.dev',
        full_name: 'Agent One',
        avatar_url: null,
        role: 'agent',
        status: 'active',
        availability: 'online',
        locale: 'en',
        time_zone: 'Asia/Ho_Chi_Minh',
      },
      permissions: ['tickets:read', 'tickets:reply'],
      isHydrated: true,
    });

    const { unmount } = render(
      <AppProviders initialLocale="en">
        <AuditLogViewer />
        <UsersManager />
        <BusinessHoursManager />
      </AppProviders>,
    );

    expect(screen.getByText(/Only administrators can inspect audit logs/i)).toBeInTheDocument();
    expect(screen.getByText(/Only administrators can manage user accounts/i)).toBeInTheDocument();
    expect(screen.getByText(/Only administrators can manage business hours/i)).toBeInTheDocument();
    unmount();
  });

  it('renders AuditLogViewer table for admins with recorded security events', async () => {
    useAuthStore.setState({
      user: {
        id: '6571a1f2c3d4e5f607182999',
        email: 'admin@kconnect.dev',
        full_name: 'Admin Root',
        avatar_url: null,
        role: 'admin',
        status: 'active',
        availability: 'online',
        locale: 'en',
        time_zone: 'Asia/Ho_Chi_Minh',
      },
      permissions: ['audit:read', 'users:manage', 'settings:write', 'settings:read'],
      isHydrated: true,
    });

    render(
      <AppProviders initialLocale="en">
        <AuditLogViewer />
      </AppProviders>,
    );

    expect(await screen.findByText('user.role_changed')).toBeInTheDocument();
  });

  it('renders ClassificationManager categories for admins (S2.1)', async () => {
    useAuthStore.setState({
      user: {
        id: '6571a1f2c3d4e5f607182999',
        email: 'admin@kconnect.dev',
        full_name: 'Admin Root',
        avatar_url: null,
        role: 'admin',
        status: 'active',
        availability: 'online',
        locale: 'en',
        time_zone: 'Asia/Ho_Chi_Minh',
      },
      permissions: ['audit:read', 'users:manage', 'settings:write', 'settings:read'],
      isHydrated: true,
    });

    render(
      <AppProviders initialLocale="en">
        <ClassificationManager />
      </AppProviders>,
    );

    expect(await screen.findByText('billing')).toBeInTheDocument();
    expect(screen.getAllByText('Billing').length).toBeGreaterThanOrEqual(1);
  });
});
