import type {
  AppSettingResponse,
  AuditLogResponse,
  AutomationRuleResponse,
  AutomationRunResponse,
  AutomationTemplateResponse,
  AutomationTestResponse,
  BusinessHoursResponse,
  CannedResponseDto,
  CategoryResponse,
  CreateAutomationRuleRequest,
  CreateBusinessHoursRequest,
  CreateCannedResponseRequest,
  CreateCategoryRequest,
  CreateCustomFieldRequest,
  CreateRoutingRuleRequest,
  CreateSlaPolicyRequest,
  CreateTagRequest,
  CreateUserRequest,
  CustomFieldDefinitionResponse,
  CustomFieldEntityType,
  NotificationPreferencesResponse,
  ReorderRoutingRulesRequest,
  RoutingRuleResponse,
  SimulateRoutingRequest,
  SimulateRoutingResponse,
  SlaPolicyResponse,
  TagResponse,
  TeamMemberRole,
  TeamResponse,
  TestAutomationRuleRequest,
  UpdateAutomationRuleRequest,
  UpdateBusinessHoursRequest,
  UpdateCannedResponseRequest,
  UpdateCategoryRequest,
  UpdateCustomFieldRequest,
  UpdateNotificationPreferencesRequest,
  UpdateRoutingRuleRequest,
  UpdateSlaPolicyRequest,
  UpdateTagRequest,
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
export interface SupportPolicy {
  notify_owner_on_support_access: boolean | null;
  support_access_requires_approval: boolean;
  allow_support_to_reply: boolean;
  approved_actor_id: string | null;
  approved_until: string | null;
}

export type SupportPolicyUpdate = Partial<
  Pick<
    SupportPolicy,
    'notify_owner_on_support_access' | 'support_access_requires_approval' | 'allow_support_to_reply'
  >
> & { approve_actor_id?: string | null };

export function readSupportPolicy() {
  return apiClient.request<SupportPolicy>('/workspaces/current/support-policy');
}

export function updateSupportPolicy(body: SupportPolicyUpdate) {
  return apiClient.request<SupportPolicy>('/workspaces/current/support-policy', {
    method: 'PUT',
    body,
  });
}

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

// Categories (S2.1)
export function listCategories(includeInactive = false): Promise<CategoryResponse[]> {
  const suffix = includeInactive ? '?include_inactive=true' : '';
  return apiClient.request<CategoryResponse[]>(`/categories${suffix}`);
}

export function createCategory(payload: CreateCategoryRequest): Promise<CategoryResponse> {
  return apiClient.request<CategoryResponse>('/categories', { method: 'POST', body: payload });
}

export function updateCategory(
  id: string,
  payload: UpdateCategoryRequest,
): Promise<CategoryResponse> {
  return apiClient.request<CategoryResponse>(`/categories/${id}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function deleteCategory(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/categories/${id}`, { method: 'DELETE' });
}

// Tags (S2.1)
export function listTags(q?: string): Promise<TagResponse[]> {
  const suffix = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
  return apiClient.request<TagResponse[]>(`/tags${suffix}`);
}

export function createTag(payload: CreateTagRequest): Promise<TagResponse> {
  return apiClient.request<TagResponse>('/tags', { method: 'POST', body: payload });
}

export function updateTag(id: string, payload: UpdateTagRequest): Promise<TagResponse> {
  return apiClient.request<TagResponse>(`/tags/${id}`, { method: 'PATCH', body: payload });
}

export function deleteTag(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/tags/${id}`, { method: 'DELETE' });
}

// Custom Fields (S2.1)
export function listCustomFields(
  entity?: CustomFieldEntityType,
): Promise<CustomFieldDefinitionResponse[]> {
  const suffix = entity ? `?entity=${entity}` : '';
  return apiClient.request<CustomFieldDefinitionResponse[]>(`/custom-fields${suffix}`);
}

export function createCustomField(
  payload: CreateCustomFieldRequest,
): Promise<CustomFieldDefinitionResponse> {
  return apiClient.request<CustomFieldDefinitionResponse>('/custom-fields', {
    method: 'POST',
    body: payload,
  });
}

export function updateCustomField(
  id: string,
  payload: UpdateCustomFieldRequest,
): Promise<CustomFieldDefinitionResponse> {
  return apiClient.request<CustomFieldDefinitionResponse>(`/custom-fields/${id}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function deleteCustomField(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/custom-fields/${id}`, { method: 'DELETE' });
}

// App Settings (S2.1 / S2.2)
export function listAppSettings(): Promise<AppSettingResponse[]> {
  return apiClient.request<AppSettingResponse[]>('/app-settings');
}

export function upsertAppSetting(key: string, value: unknown): Promise<AppSettingResponse> {
  return apiClient.request<AppSettingResponse>(`/app-settings/${encodeURIComponent(key)}`, {
    method: 'PUT',
    body: { value },
  });
}

// Routing Rules (S2.2)
export function listRoutingRules(): Promise<RoutingRuleResponse[]> {
  return apiClient.request<RoutingRuleResponse[]>('/routing-rules');
}

export function createRoutingRule(payload: CreateRoutingRuleRequest): Promise<RoutingRuleResponse> {
  return apiClient.request<RoutingRuleResponse>('/routing-rules', {
    method: 'POST',
    body: payload,
  });
}

export function updateRoutingRule(
  id: string,
  payload: UpdateRoutingRuleRequest,
): Promise<RoutingRuleResponse> {
  return apiClient.request<RoutingRuleResponse>(`/routing-rules/${id}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function reorderRoutingRules(
  payload: ReorderRoutingRulesRequest,
): Promise<RoutingRuleResponse[]> {
  return apiClient.request<RoutingRuleResponse[]>('/routing-rules/reorder', {
    method: 'PUT',
    body: payload,
  });
}

export function deleteRoutingRule(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/routing-rules/${id}`, { method: 'DELETE' });
}

export function simulateRouting(payload: SimulateRoutingRequest): Promise<SimulateRoutingResponse> {
  return apiClient.request<SimulateRoutingResponse>('/routing-rules/simulate', {
    method: 'POST',
    body: payload,
  });
}

// SLA Policies (S2.6)
export function listSlaPolicies(): Promise<SlaPolicyResponse[]> {
  return apiClient.request<SlaPolicyResponse[]>('/sla-policies');
}

export function createSlaPolicy(payload: CreateSlaPolicyRequest): Promise<SlaPolicyResponse> {
  return apiClient.request<SlaPolicyResponse>('/sla-policies', {
    method: 'POST',
    body: payload,
  });
}

export function updateSlaPolicy(
  id: string,
  payload: UpdateSlaPolicyRequest,
): Promise<SlaPolicyResponse> {
  return apiClient.request<SlaPolicyResponse>(`/sla-policies/${id}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function deleteSlaPolicy(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/sla-policies/${id}`, { method: 'DELETE' });
}

// Automation Rules (S3.1)
export function listAutomationRules(): Promise<AutomationRuleResponse[]> {
  return apiClient.request<AutomationRuleResponse[]>('/automation-rules');
}

export function listAutomationTemplates(): Promise<AutomationTemplateResponse[]> {
  return apiClient.request<AutomationTemplateResponse[]>('/automation-rules/templates');
}

export function createAutomationRule(
  payload: CreateAutomationRuleRequest,
): Promise<AutomationRuleResponse> {
  return apiClient.request<AutomationRuleResponse>('/automation-rules', {
    method: 'POST',
    body: payload,
  });
}

export function updateAutomationRule(
  id: string,
  payload: UpdateAutomationRuleRequest,
): Promise<AutomationRuleResponse> {
  return apiClient.request<AutomationRuleResponse>(`/automation-rules/${id}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function deleteAutomationRule(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/automation-rules/${id}`, { method: 'DELETE' });
}

export function listAutomationRuns(id: string, limit = 30): Promise<AutomationRunResponse[]> {
  return apiClient.request<AutomationRunResponse[]>(`/automation-rules/${id}/runs?limit=${limit}`);
}

export function testAutomationRule(
  id: string,
  payload: TestAutomationRuleRequest,
): Promise<AutomationTestResponse> {
  return apiClient.request<AutomationTestResponse>(`/automation-rules/${id}/test`, {
    method: 'POST',
    body: payload,
  });
}

// Notification preferences (S3.5 / FR-NTF-004)
export function getNotificationPreferences(): Promise<NotificationPreferencesResponse> {
  return apiClient.request<NotificationPreferencesResponse>('/notifications/preferences');
}

export function updateNotificationPreferences(
  payload: UpdateNotificationPreferencesRequest,
): Promise<NotificationPreferencesResponse> {
  return apiClient.request<NotificationPreferencesResponse>('/notifications/preferences', {
    method: 'PUT',
    body: payload,
  });
}
