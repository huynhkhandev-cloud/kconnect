import type {
  AuditLogResponse,
  BusinessHoursResponse,
  CannedResponseDto,
  CreateBusinessHoursRequest,
  CreateCannedResponseRequest,
  CreateUserRequest,
  TeamMemberRole,
  TeamResponse,
  UpdateBusinessHoursRequest,
  UpdateCannedResponseRequest,
  UpdateUserRequest,
  UserResponse,
} from '@kconnect/shared';
import { apiClient } from '@/lib/http/api.client';

// Users
export function listUsers(): Promise<UserResponse[]> {
  return apiClient.request<UserResponse[]>('/users?limit=100');
}

export function createUser(payload: CreateUserRequest): Promise<UserResponse> {
  return apiClient.request<UserResponse>('/users', { method: 'POST', body: payload });
}

export function updateUser(id: string, payload: UpdateUserRequest): Promise<UserResponse> {
  return apiClient.request<UserResponse>(`/users/${id}`, { method: 'PATCH', body: payload });
}

export function disableUser(id: string): Promise<UserResponse> {
  return apiClient.request<UserResponse>(`/users/${id}/disable`, { method: 'POST' });
}

export function enableUser(id: string): Promise<UserResponse> {
  return apiClient.request<UserResponse>(`/users/${id}/enable`, { method: 'POST' });
}

export function logoutAllSessions(): Promise<{ revoked_count: number }> {
  return apiClient.request<{ revoked_count: number }>('/auth/logout-all', { method: 'POST' });
}

// Teams
export function listTeams(): Promise<TeamResponse[]> {
  return apiClient.request<TeamResponse[]>('/teams');
}

export function createTeam(payload: { name: string; description?: string }): Promise<TeamResponse> {
  return apiClient.request<TeamResponse>('/teams', { method: 'POST', body: payload });
}

export function deleteTeam(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/teams/${id}`, { method: 'DELETE' });
}

export function replaceTeamMembers(
  teamId: string,
  members: Array<{ user_id: string; role: TeamMemberRole }>,
): Promise<unknown> {
  return apiClient.request(`/teams/${teamId}/members`, {
    method: 'PUT',
    body: { members },
  });
}

// Canned Responses (S1.10)
export function listAllCannedResponses(q?: string): Promise<CannedResponseDto[]> {
  const suffix = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
  return apiClient.request<CannedResponseDto[]>(`/canned-responses${suffix}`);
}

export function createCannedResponse(
  payload: CreateCannedResponseRequest,
): Promise<CannedResponseDto> {
  return apiClient.request<CannedResponseDto>('/canned-responses', {
    method: 'POST',
    body: payload,
  });
}

export function updateCannedResponse(
  id: string,
  payload: UpdateCannedResponseRequest,
): Promise<CannedResponseDto> {
  return apiClient.request<CannedResponseDto>(`/canned-responses/${id}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function deleteCannedResponse(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/canned-responses/${id}`, { method: 'DELETE' });
}

// Business Hours (S1.12)
export function listBusinessHours(): Promise<BusinessHoursResponse[]> {
  return apiClient.request<BusinessHoursResponse[]>('/business-hours');
}

export function createBusinessHours(
  payload: CreateBusinessHoursRequest,
): Promise<BusinessHoursResponse> {
  return apiClient.request<BusinessHoursResponse>('/business-hours', {
    method: 'POST',
    body: payload,
  });
}

export function updateBusinessHours(
  id: string,
  payload: UpdateBusinessHoursRequest,
): Promise<BusinessHoursResponse> {
  return apiClient.request<BusinessHoursResponse>(`/business-hours/${id}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function deleteBusinessHours(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/business-hours/${id}`, { method: 'DELETE' });
}

// Audit Logs (S1.13)
export function listAuditLogs(params: {
  action?: string;
  entity_type?: string;
  cursor?: string;
  limit?: number;
}): Promise<AuditLogResponse[]> {
  const qs = new URLSearchParams();
  qs.set('limit', String(params.limit ?? 30));
  if (params.action?.trim()) qs.set('action', params.action.trim());
  if (params.entity_type?.trim()) qs.set('entity_type', params.entity_type.trim());
  if (params.cursor) qs.set('cursor', params.cursor);
  return apiClient.request<AuditLogResponse[]>(`/audit-logs?${qs.toString()}`);
}
