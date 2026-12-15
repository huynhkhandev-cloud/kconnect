import type {
  ApiTokenDto,
  CreateApiTokenInput,
  CreateApiTokenResponse,
  CreateWebhookEndpointInput,
  CreateWebhookEndpointResponse,
  WebhookDeliveryDto,
  WebhookEndpointDto,
} from '@kconnect/shared';
import { apiClient } from '@/lib/http/api.client';

export const API_TOKENS_QUERY_KEY = ['integrations', 'api-tokens'] as const;
export const WEBHOOKS_QUERY_KEY = ['integrations', 'webhooks'] as const;

export function listApiTokens(): Promise<ApiTokenDto[]> {
  return apiClient.request<ApiTokenDto[]>('/integrations/api-tokens');
}

export function createApiToken(payload: CreateApiTokenInput): Promise<CreateApiTokenResponse> {
  return apiClient.request<CreateApiTokenResponse>('/integrations/api-tokens', {
    method: 'POST',
    body: payload,
  });
}

export function revokeApiToken(id: string): Promise<ApiTokenDto> {
  return apiClient.request<ApiTokenDto>(`/integrations/api-tokens/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function listWebhookEndpoints(): Promise<WebhookEndpointDto[]> {
  return apiClient.request<WebhookEndpointDto[]>('/integrations/webhooks');
}

export function createWebhookEndpoint(
  payload: CreateWebhookEndpointInput,
): Promise<CreateWebhookEndpointResponse> {
  return apiClient.request<CreateWebhookEndpointResponse>('/integrations/webhooks', {
    method: 'POST',
    body: payload,
  });
}

export function deleteWebhookEndpoint(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/integrations/webhooks/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function testWebhookEndpoint(id: string): Promise<WebhookDeliveryDto> {
  return apiClient.request<WebhookDeliveryDto>(
    `/integrations/webhooks/${encodeURIComponent(id)}/test`,
    { method: 'POST' },
  );
}

export function listWebhookDeliveries(id: string): Promise<WebhookDeliveryDto[]> {
  return apiClient.request<WebhookDeliveryDto[]>(
    `/integrations/webhooks/${encodeURIComponent(id)}/deliveries`,
  );
}
