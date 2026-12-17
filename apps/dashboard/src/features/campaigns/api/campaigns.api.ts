import type {
  CreateCampaignRequest,
  CreateMessageTemplateRequest,
  CreateSendingDomainRequest,
} from '@kconnect/shared';
import { apiClient } from '@/lib/http/api.client';

export const CAMPAIGNS_QUERY_KEY = ['campaigns', 'list'] as const;
export const TEMPLATES_QUERY_KEY = ['campaigns', 'templates'] as const;
export const SENDING_DOMAINS_QUERY_KEY = ['campaigns', 'domains'] as const;

export interface CampaignSummary {
  id: string;
  name: string;
  channel: string;
  status: string;
  totals: {
    targeted: number;
    eligible: number;
    sent: number;
    delivered: number;
    opened: number;
    unsubscribed: number;
    cost_vnd: number;
  };
}

export interface TemplateSummary {
  id: string;
  name: string;
  channel: string;
  subject: string | null;
}

export interface SendingDomainSummary {
  id: string;
  domain: string;
  verified: boolean;
}

export function listCampaigns(): Promise<{ items: CampaignSummary[] }> {
  return apiClient.request('/campaigns');
}

export function createCampaign(payload: CreateCampaignRequest): Promise<CampaignSummary> {
  return apiClient.request('/campaigns', { method: 'POST', body: JSON.stringify(payload) });
}

export function sendCampaignNow(id: string): Promise<CampaignSummary> {
  return apiClient.request(`/campaigns/${id}/send`, { method: 'POST' });
}

export function listTemplates(): Promise<{ items: TemplateSummary[] }> {
  return apiClient.request('/templates');
}

export function createTemplate(payload: CreateMessageTemplateRequest): Promise<TemplateSummary> {
  return apiClient.request('/templates', { method: 'POST', body: JSON.stringify(payload) });
}

export function listSendingDomains(): Promise<{ items: SendingDomainSummary[] }> {
  return apiClient.request('/sending-domains');
}

export function createSendingDomain(
  payload: CreateSendingDomainRequest,
): Promise<SendingDomainSummary> {
  return apiClient.request('/sending-domains', { method: 'POST', body: JSON.stringify(payload) });
}

export function verifySendingDomain(id: string): Promise<SendingDomainSummary> {
  return apiClient.request(`/sending-domains/${id}/verify`, { method: 'POST' });
}
