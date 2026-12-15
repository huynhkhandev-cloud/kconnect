import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '@kconnect/shared';
import { AppProviders } from '@/components/providers/AppProviders';
import { useAuthStore } from '@/features/auth/store/auth.store';
import * as settingsApi from '../api/settings.api';
import { AuditLogViewer } from './AuditLogViewer';
import { BusinessHoursManager } from './BusinessHoursManager';
import { ClassificationManager } from './ClassificationManager';
import { ProfileSettings } from './ProfileSettings';
import { RoutingRulesManager } from './RoutingRulesManager';
import { SlaPoliciesManager } from './SlaPoliciesManager';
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
    mockedApi.listRoutingRules.mockResolvedValue([
      {
        id: '6571a1f2c3d4e5f607182920',
        name: 'Refund to Billing',
        position: 0,
        is_active: true,
        conditions: {
          match: 'all',
          items: [{ field: 'message.content', operator: 'contains', value: 'refund' }],
        },
        target: {
          team_id: null,
          assignee_id: null,
          priority: 'high',
          category_id: null,
        },
        stop_on_match: true,
        created_at: '2026-12-15T01:00:00.000Z',
        updated_at: '2026-12-15T01:00:00.000Z',
      },
    ]);
    mockedApi.listSlaPolicies.mockResolvedValue([
      {
        id: '6571a1f2c3d4e5f607182930',
        name: 'Standard SLA',
        is_default: true,
        is_active: true,
        conditions: null,
        targets: {
          low: { first_response_minutes: 120, resolution_minutes: 1440 },
          normal: { first_response_minutes: 60, resolution_minutes: 480 },
          high: { first_response_minutes: 30, resolution_minutes: 240 },
          urgent: { first_response_minutes: 15, resolution_minutes: 120 },
        },
        business_hours_only: true,
        business_hours_id: null,
        at_risk_threshold_percent: 80,
        pause_on_statuses: ['pending'],
        created_at: '2026-12-15T01:00:00.000Z',
        updated_at: '2026-12-15T01:00:00.000Z',
      },
    ]);
    mockedApi.getNotificationPreferences.mockResolvedValue({
      user_id: '6571a1f2c3d4e5f607182998',
      preferences: DEFAULT_NOTIFICATION_PREFERENCES,
      updated_at: null,
    });
    mockedApi.updateNotificationPreferences.mockResolvedValue({
      user_id: '6571a1f2c3d4e5f607182998',
      preferences: {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        new_message: { in_app: true, browser: true, email: false },
      },
      updated_at: '2026-12-15T02:00:00.000Z',
    });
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

  it('renders RoutingRulesManager rules and simulator for admins (S2.2)', async () => {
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
        <RoutingRulesManager />
      </AppProviders>,
    );

    expect(await screen.findByText('Refund to Billing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Simulate/i })).toBeInTheDocument();
  });

  it('renders SlaPoliciesManager policies for admins (S2.6)', async () => {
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
        <SlaPoliciesManager />
      </AppProviders>,
    );

    expect(await screen.findByText('Standard SLA')).toBeInTheDocument();
  });

  it('renders and persists notification preferences matrix in ProfileSettings (S3.5)', async () => {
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
      permissions: ['tickets:read'],
      isHydrated: true,
    });

    render(
      <AppProviders initialLocale="en">
        <ProfileSettings />
      </AppProviders>,
    );

    const emailCheckbox = await screen.findByLabelText('New customer message — email');
    expect(emailCheckbox).toBeChecked();

    fireEvent.click(emailCheckbox);
    await waitFor(() => {
      expect(settingsApi.updateNotificationPreferences).toHaveBeenCalledWith({
        preferences: { new_message: { email: false } },
      });
    });
  });
});
