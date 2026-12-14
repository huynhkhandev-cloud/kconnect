import type {
  AcceptInviteRequest,
  AuthMeResponse,
  ForgotPasswordRequest,
  LoginRequest,
  ResetPasswordRequest,
  UserAvailability,
  UserResponse,
} from '@kconnect/shared';
import { apiClient, type BffAuthSessionResponse } from '@/lib/http/api.client';
import { clearAccessToken, setAccessToken } from '@/lib/http/auth-token.store';

export const authApi = {
  async login(payload: LoginRequest): Promise<BffAuthSessionResponse> {
    const res = await apiClient.requestBff<BffAuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    });
    setAccessToken(res.access_token);
    return res;
  },

  async refresh(): Promise<BffAuthSessionResponse> {
    return apiClient.refreshSession();
  },

  async logout(): Promise<void> {
    try {
      await apiClient.requestBff('/api/auth/logout', { method: 'POST' });
    } finally {
      clearAccessToken();
    }
  },

  async getMe(): Promise<AuthMeResponse> {
    return apiClient.request<AuthMeResponse>('/auth/me');
  },

  async forgotPassword(payload: ForgotPasswordRequest): Promise<{ accepted: true }> {
    return apiClient.request<{ accepted: true }>('/auth/forgot-password', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    });
  },

  async resetPassword(payload: ResetPasswordRequest): Promise<{ reset: true }> {
    return apiClient.request<{ reset: true }>('/auth/reset-password', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    });
  },

  async acceptInvite(payload: AcceptInviteRequest): Promise<BffAuthSessionResponse> {
    const res = await apiClient.requestBff<BffAuthSessionResponse>('/api/auth/accept-invite', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    });
    setAccessToken(res.access_token);
    return res;
  },

  async updateAvailability(availability: UserAvailability): Promise<UserResponse> {
    return apiClient.request<UserResponse>('/users/me/availability', {
      method: 'PUT',
      body: { availability },
    });
  },
};
