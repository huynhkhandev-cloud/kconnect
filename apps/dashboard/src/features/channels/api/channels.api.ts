import type {
  ChannelEmbedSnippetResponse,
  ChannelResponse,
  CreateChannelRequest,
  RotateChannelTokenResponse,
  RotateIdentitySecretResponse,
  UpdateChannelRequest,
} from '@kconnect/shared';
import { apiClient } from '@/lib/http/api.client';

export const CHANNELS_QUERY_KEY = ['channels'] as const;

export function listChannels(): Promise<ChannelResponse[]> {
  return apiClient.request<ChannelResponse[]>('/channels');
}

export function createChannel(payload: CreateChannelRequest): Promise<ChannelResponse> {
  return apiClient.request<ChannelResponse>('/channels', {
    method: 'POST',
    body: payload,
  });
}

export function updateChannel(id: string, payload: UpdateChannelRequest): Promise<ChannelResponse> {
  return apiClient.request<ChannelResponse>(`/channels/${id}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function deleteChannel(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/channels/${id}`, {
    method: 'DELETE',
  });
}

export function rotateChannelToken(id: string): Promise<RotateChannelTokenResponse> {
  return apiClient.request<RotateChannelTokenResponse>(`/channels/${id}/rotate-token`, {
    method: 'POST',
  });
}

export function rotateChannelIdentitySecret(id: string): Promise<RotateIdentitySecretResponse> {
  return apiClient.request<RotateIdentitySecretResponse>(`/channels/${id}/rotate-identity-secret`, {
    method: 'POST',
  });
}

export function getChannelEmbedSnippet(id: string): Promise<ChannelEmbedSnippetResponse> {
  return apiClient.request<ChannelEmbedSnippetResponse>(`/channels/${id}/embed-snippet`);
}
