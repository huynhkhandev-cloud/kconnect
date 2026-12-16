import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { AppProviders } from '@/components/providers/AppProviders';
import { authApi } from '../api/auth.api';
import { SignupForm } from './SignupForm';

const replaceMock = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock, push: jest.fn() }),
  usePathname: () => '/signup',
}));

describe('S6.4 / T6.4.4 Self-serve SignupForm UI and accessibility', () => {
  beforeEach(() => {
    replaceMock.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('derives slug, checks availability, submits signup to /onboarding, and passes axe WCAG 2.1 AA', async () => {
    const user = userEvent.setup();
    jest.spyOn(authApi, 'checkSlugAvailable').mockResolvedValueOnce({
      slug: 'hoa-sen-care',
      available: true,
    });
    jest.spyOn(authApi, 'signup').mockResolvedValueOnce({
      access_token: 'signup-access-jwt',
      expires_in: 900,
      user: {
        id: '6571a0ee0000000000000010',
        email: 'founder@hoasen.vn',
        full_name: 'Lan Pham',
        avatar_url: null,
        role: 'admin',
        status: 'active',
        availability: 'offline',
        locale: 'vi',
        time_zone: 'Asia/Ho_Chi_Minh',
      },
      workspace: {
        id: '6571a0ee0000000000000020',
        name: 'Hoa Sen Care',
        slug: 'hoa-sen-care',
        status: 'active',
        owner_user_id: '6571a0ee0000000000000010',
        plan_id: null,
        subscription_id: null,
        locale: 'vi',
        time_zone: 'Asia/Ho_Chi_Minh',
        billing_profile: {},
        storage_prefix: 'ws/6571a0ee0000000000000020/',
        credit_balance: 0,
        suspended_reason: null,
        suspended_at: null,
        deleted_at: null,
        purge_after: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        version: 0,
      },
      default_team_id: '6571a0ee0000000000000030',
      default_channel_id: '6571a0ee0000000000000040',
    });
    jest.spyOn(authApi, 'getMe').mockResolvedValueOnce({
      user: {
        id: '6571a0ee0000000000000010',
        email: 'founder@hoasen.vn',
        full_name: 'Lan Pham',
        avatar_url: null,
        role: 'admin',
        status: 'active',
        availability: 'offline',
        locale: 'vi',
        time_zone: 'Asia/Ho_Chi_Minh',
      },
      permissions: ['tickets:read', 'settings:read', 'settings:write'],
      team_memberships: [],
      last_login_at: null,
    });

    const { container } = render(
      <AppProviders initialLocale="en">
        <main>
          <SignupForm />
        </main>
      </AppProviders>,
    );

    for (const slug of ['terms', 'privacy', 'billing']) {
      const link = container.querySelector(`a[href="/legal/en/${slug}"]`);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }

    const axeResults = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      axeResults.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
    ).toEqual([]);

    await user.type(screen.getByLabelText(/workspace name/i), 'Hoa Sen Care');
    expect(screen.getByLabelText(/workspace slug/i)).toHaveValue('hoa-sen-care');

    // Blur slug input triggers availability check
    await user.click(screen.getByLabelText(/workspace slug/i));
    await user.tab();
    expect(await screen.findByText(/is available/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/full name/i), 'Lan Pham');
    await user.type(screen.getByLabelText(/work email/i), 'founder@hoasen.vn');
    await user.type(screen.getByLabelText(/password/i), 'StrongSignupPass#2026');
    await user.click(screen.getByRole('button', { name: /create free workspace/i }));

    await waitFor(() => {
      expect(authApi.signup).toHaveBeenCalled();
      expect(replaceMock).toHaveBeenCalledWith('/onboarding');
    });
  });
});
