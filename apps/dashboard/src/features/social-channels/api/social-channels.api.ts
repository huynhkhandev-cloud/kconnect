import type {
  ChannelAccountDto,
  ChannelCapabilitiesDto,
  ConnectOfficialSocialAccountRequest,
  ConnectPersonalSocialAccountRequest,
  OutboundDeliveryDto,
  OutboundDeliveryStatus,
  SendZnsTemplateRequest,
} from '@kconnect/shared';
import { apiClient } from '@/lib/http/api.client';

export const SOCIAL_ACCOUNTS_QUERY_KEY = ['social-channels', 'accounts'] as const;
export const SOCIAL_DELIVERIES_QUERY_KEY = ['social-channels', 'deliveries'] as const;

export function listSocialAccounts(): Promise<{
  items: ChannelAccountDto[];
  personal_kill_switch: boolean;
}> {
  return apiClient.request('/social/accounts');
}

export function connectOfficialSocialAccount(
  payload: ConnectOfficialSocialAccountRequest,
): Promise<ChannelAccountDto> {
  return apiClient.request('/social/accounts/official', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function connectPersonalSocialAccount(
  payload: ConnectPersonalSocialAccountRequest,
): Promise<ChannelAccountDto> {
  return apiClient.request('/social/accounts/personal', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function disconnectSocialAccount(id: string): Promise<{ disconnected: true }> {
  return apiClient.request(`/social/accounts/${id}`, {
    method: 'DELETE',
  });
}

export function getSocialAccountCapabilities(
  id: string,
  params?: { lastCustomerMessageAt?: string; senderType?: 'agent' | 'bot' },
): Promise<ChannelCapabilitiesDto> {
  const qs = new URLSearchParams();
  if (params?.lastCustomerMessageAt)
    qs.set('last_customer_message_at', params.lastCustomerMessageAt);
  if (params?.senderType) qs.set('sender_type', params.senderType);
  const query = qs.toString();
  return apiClient.request(
    query ? `/social/accounts/${id}/capabilities?${query}` : `/social/accounts/${id}/capabilities`,
  );
}

export function sendZnsTemplateMessage(
  payload: SendZnsTemplateRequest,
): Promise<OutboundDeliveryDto> {
  return apiClient.request('/social/zns/send', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function listSocialDeliveries(filter?: {
  status?: OutboundDeliveryStatus;
  limit?: number;
}): Promise<{ items: OutboundDeliveryDto[] }> {
  const qs = new URLSearchParams();
  if (filter?.status) qs.set('status', filter.status);
  if (filter?.limit) qs.set('limit', String(filter.limit));
  const query = qs.toString();
  return apiClient.request(query ? `/social/deliveries?${query}` : '/social/deliveries');
}

export function retrySocialDelivery(id: string): Promise<OutboundDeliveryDto> {
  return apiClient.request(`/social/deliveries/${id}/retry`, {
    method: 'POST',
  });
}
