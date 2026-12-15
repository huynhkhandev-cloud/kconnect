import type { ApiTokenScope, WebhookDeliveryStatus, WebhookEventType } from '@kconnect/shared';
import type {
  ApiTokenEntity,
  WebhookDeliveryEntity,
  WebhookEndpointEntity,
} from './integrations.entity';

export const INTEGRATIONS_REPOSITORY = Symbol('INTEGRATIONS_REPOSITORY');

export interface CreateApiTokenRecord {
  name: string;
  tokenPrefix: string;
  tokenHash: string;
  scopes: ApiTokenScope[];
  createdByUserId: string;
  expiresAt: Date | null;
}

export interface CreateWebhookEndpointRecord {
  name: string;
  url: string;
  events: WebhookEventType[];
  secretEncrypted: string;
  isActive: boolean;
  createdByUserId: string;
}

export interface UpdateWebhookEndpointRecord {
  name?: string;
  url?: string;
  events?: WebhookEventType[];
  isActive?: boolean;
}

export interface CreateWebhookDeliveryRecord {
  endpointId: string;
  deliveryId: string;
  eventType: WebhookEventType;
  payload: Record<string, unknown>;
  maxAttempts: number;
}

export interface UpdateWebhookDeliveryRecord {
  status: WebhookDeliveryStatus;
  attemptCount: number;
  responseStatus: number | null;
  errorMessage: string | null;
  nextRetryAt: Date | null;
  deliveredAt: Date | null;
}

export interface IntegrationsRepository {
  listApiTokens(): Promise<ApiTokenEntity[]>;
  findApiTokenByHash(tokenHash: string): Promise<ApiTokenEntity | null>;
  createApiToken(input: CreateApiTokenRecord): Promise<ApiTokenEntity>;
  revokeApiToken(id: string, revokedAt: Date): Promise<ApiTokenEntity | null>;
  touchApiTokenLastUsed(id: string, now: Date): Promise<void>;

  listWebhookEndpoints(): Promise<WebhookEndpointEntity[]>;
  findActiveEndpointsForEvent(eventType: WebhookEventType): Promise<WebhookEndpointEntity[]>;
  findWebhookEndpointById(id: string): Promise<WebhookEndpointEntity | null>;
  createWebhookEndpoint(input: CreateWebhookEndpointRecord): Promise<WebhookEndpointEntity>;
  updateWebhookEndpoint(
    id: string,
    patch: UpdateWebhookEndpointRecord,
  ): Promise<WebhookEndpointEntity | null>;
  deleteWebhookEndpoint(id: string): Promise<boolean>;

  createWebhookDelivery(input: CreateWebhookDeliveryRecord): Promise<WebhookDeliveryEntity>;
  updateWebhookDelivery(
    id: string,
    patch: UpdateWebhookDeliveryRecord,
  ): Promise<WebhookDeliveryEntity | null>;
  listDeliveriesForEndpoint(endpointId: string, limit: number): Promise<WebhookDeliveryEntity[]>;
  claimDueDelivery(now: Date, leaseUntil: Date): Promise<WebhookDeliveryEntity | null>;
}
