import type { ApiTokenScope, WebhookDeliveryStatus, WebhookEventType } from '@kconnect/shared';

export interface ApiTokenEntity {
  workspaceId?: string;
  id: string;
  name: string;
  tokenPrefix: string;
  tokenHash: string;
  scopes: ApiTokenScope[];
  createdByUserId: string;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface WebhookEndpointEntity {
  id: string;
  name: string;
  url: string;
  events: WebhookEventType[];
  secretEncrypted: string;
  isActive: boolean;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface WebhookDeliveryEntity {
  id: string;
  endpointId: string;
  deliveryId: string;
  eventType: WebhookEventType;
  payload: Record<string, unknown>;
  status: WebhookDeliveryStatus;
  attemptCount: number;
  maxAttempts: number;
  responseStatus: number | null;
  errorMessage: string | null;
  nextRetryAt: Date | null;
  deliveredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
