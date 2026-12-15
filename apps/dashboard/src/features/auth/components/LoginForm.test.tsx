import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppProviders } from '@/components/providers/AppProviders';
import { ApiClientError } from '@/lib/http/api.client';
import { authApi } from '../api/auth.api';
import { AcceptInviteForm } from './AcceptInviteForm';
import { LoginForm } from './LoginForm';

const replaceMock = jest.fn();
let mockParams = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: replaceMock,
    push: jest.fn(),
  }),
  useSearchParams: () => mockParams,
  usePathname: () => '/login',
}));

describe('FR-AUTH-001 & T0.8.4 Auth forms (Login and Accept Invite)', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    mockParams = new URLSearchParams();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('validates login fields with shared Zod schema and displays API error messages', async () => {
    const user = userEvent.setup();
    jest.spyOn(authApi, 'login').mockRejectedValueOnce(
      new ApiClientError({
        status: 401,
        code: 'invalid_credentials',
        message: 'Invalid email or password',
      }),
    );

    render(
      <AppProviders initialLocale="en">
        <LoginForm />
      </AppProviders>,
    );

    // Invalid email blocked by client Zod validation before calling API
    await user.type(screen.getByLabelText(/work email/i), 'not-an-email');
    await user.type(screen.getByLabelText(/password/i), 'secret');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(authApi.login).not.toHaveBeenCalled();

    // Valid shape -> calls API and surfaces generic failure banner
    await user.clear(screen.getByLabelText(/work email/i));
    await user.type(screen.getByLabelText(/work email/i), 'agent@kconnect.test');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
  });

  it('allows an invited user to set a password and redirects to /inbox', async () => {
    const user = userEvent.setup();
    mockParams = new URLSearchParams('token=invite-token-1234567890abcdef');

    jest.spyOn(authApi, 'acceptInvite').mockResolvedValueOnce({
      access_token: 'new-access-jwt',
      expires_in: 900,
      user: {
        id: '6571a0ee0000000000000001',
        email: 'invited@kconnect.test',
        full_name: 'New Agent',
        avatar_url: null,
        role: 'agent',
        status: 'active',
        availability: 'offline',
        locale: 'en',
        time_zone: 'Asia/Ho_Chi_Minh',
      },
    });
    jest.spyOn(authApi, 'getMe').mockResolvedValueOnce({
      user: {
        id: '6571a0ee0000000000000001',
        email: 'invited@kconnect.test',
        full_name: 'New Agent',
        avatar_url: null,
        role: 'agent',
        status: 'active',
        availability: 'offline',
        locale: 'en',
        time_zone: 'Asia/Ho_Chi_Minh',
      },
      permissions: ['tickets:read', 'contacts:read'],
      team_memberships: [],
      last_login_at: null,
    });

    render(
      <AppProviders initialLocale="en">
        <AcceptInviteForm />
      </AppProviders>,
    );

    await user.type(screen.getByLabelText(/full name/i), 'New Agent');
    await user.type(screen.getByLabelText(/new password/i), 'StrongInvitePass#2026');
    await user.click(screen.getByRole('button', { name: /activate & continue/i }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/inbox');
    });
  });

  it('prompts for a two-factor verification code when login returns mfa_required (S2.10)', async () => {
    const user = userEvent.setup();
    jest.spyOn(authApi, 'login').mockResolvedValueOnce({
      mfa_required: true,
      challenge_token: 'mfa-challenge-jwt-token-123456',
    });
    jest.spyOn(authApi, 'verifyMfaChallenge').mockResolvedValueOnce({
      access_token: 'verified-access-jwt',
      expires_in: 900,
      user: {
        id: '6571a0ee0000000000000002',
        email: 'admin@kconnect.test',
        full_name: 'Admin User',
        avatar_url: null,
        role: 'admin',
        status: 'active',
        availability: 'online',
        locale: 'en',
        time_zone: 'Asia/Ho_Chi_Minh',
        two_factor_enabled: true,
      },
    });
    jest.spyOn(authApi, 'getMe').mockResolvedValueOnce({
      user: {
        id: '6571a0ee0000000000000002',
        email: 'admin@kconnect.test',
        full_name: 'Admin User',
        avatar_url: null,
        role: 'admin',
        status: 'active',
        availability: 'online',
        locale: 'en',
        time_zone: 'Asia/Ho_Chi_Minh',
        two_factor_enabled: true,
      },
      permissions: ['tickets:read'],
      team_memberships: [],
      last_login_at: null,
    });

    render(
      <AppProviders initialLocale="en">
        <LoginForm />
      </AppProviders>,
    );

    await user.type(screen.getByLabelText(/work email/i), 'admin@kconnect.test');
    await user.type(screen.getByLabelText(/password/i), 'StrongPass#2026');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText(/two-factor verification/i)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/verification code/i), '123456');
    await user.click(screen.getByRole('button', { name: /verify & sign in/i }));

    await waitFor(() => {
      expect(authApi.verifyMfaChallenge).toHaveBeenCalledWith({
        challenge_token: 'mfa-challenge-jwt-token-123456',
        code: '123456',
      });
      expect(replaceMock).toHaveBeenCalledWith('/inbox');
    });
  });
});
