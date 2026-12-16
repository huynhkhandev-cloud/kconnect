import { authApi } from '@/features/auth/api/auth.api';
import { ApiClientError } from '@/lib/http/api.client';

// BFF requests don't participate in the API client's expired access token retry.
export async function switchWorkspace(workspaceId: string) {
  try {
    return await authApi.switchWorkspace(workspaceId);
  } catch (error) {
    if (
      !(error instanceof ApiClientError) ||
      error.status !== 401 ||
      error.code !== 'token_expired'
    ) {
      throw error;
    }
    await authApi.refresh();
    return authApi.switchWorkspace(workspaceId);
  }
}
