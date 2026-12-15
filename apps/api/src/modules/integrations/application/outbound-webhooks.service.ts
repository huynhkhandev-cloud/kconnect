import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type {
  CreateWebhookEndpointInput,
  CreateWebhookEndpointResponse,
  UpdateWebhookEndpointInput,
  WebhookDeliveryDto,
  WebhookEndpointDto,
  WebhookEventType,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import { DOMAIN_EVENTS } from '../../../common/events/domain-events.constants';
import { decryptSecret, encryptSecret } from '../../../common/security/encryption.util';
import { AUDIT_LOG_REPOSITORY, type AuditLogRepository } from '../../audit';
import type { WebhookDeliveryEntity, WebhookEndpointEntity } from '../domain/integrations.entity';
import {
  INTEGRATIONS_REPOSITORY,
  type IntegrationsRepository,
} from '../domain/integrations.repository';
import {
  WEBHOOK_HTTP_CLIENT,
  type WebhookDispatchResponse,
  type WebhookHttpClient,
} from '../domain/webhook-http.port';
import {
  computeOutboundWebhookSignature,
  computeWebhookRetryDelayMs,
  generateWebhookSecret,
  validateSsrfSafeWebhookUrl,
} from '../domain/webhook-security.util';

const DEFAULT_MAX_ATTEMPTS = 5;
const DISPATCH_TIMEOUT_MS = 8_000;

@Injectable()
export class OutboundWebhooksService {
  private readonly logger = new Logger(OutboundWebhooksService.name);

  constructor(
    @Inject(INTEGRATIONS_REPOSITORY)
    private readonly repo: IntegrationsRepository,
    private readonly config: AppConfigService,
    @Inject(WEBHOOK_HTTP_CLIENT)
    private readonly httpClient: WebhookHttpClient,
    @Inject(AUDIT_LOG_REPOSITORY)
    private readonly auditRepo: AuditLogRepository,
  ) {}

  async listEndpoints(): Promise<WebhookEndpointDto[]> {
    const list = await this.repo.listWebhookEndpoints();
    return list.map((e) => this.toEndpointDto(e));
  }

  async createEndpoint(
    actor: AuthenticatedUser,
    input: CreateWebhookEndpointInput,
  ): Promise<CreateWebhookEndpointResponse> {
    this.assertSafeUrl(input.url);
    const signingSecret = generateWebhookSecret();
    const secretEncrypted = encryptSecret(signingSecret, this.config.get('APP_ENCRYPTION_KEY'));

    const created = await this.repo.createWebhookEndpoint({
      name: input.name.trim(),
      url: input.url.trim(),
      events: Array.from(new Set(input.events)),
      secretEncrypted,
      isActive: input.is_active ?? true,
      createdByUserId: actor.id,
    });

    await this.auditRepo.create({
      actorType: 'user',
      actorId: actor.id,
      action: 'webhook.created',
      entityType: 'webhook_endpoint',
      entityId: created.id,
      changes: {
        after: { name: created.name, origin: new URL(created.url).origin, events: created.events },
      },
    });

    return {
      ...this.toEndpointDto(created),
      signing_secret: signingSecret,
    };
  }

  async updateEndpoint(
    actor: AuthenticatedUser,
    id: string,
    input: UpdateWebhookEndpointInput,
  ): Promise<WebhookEndpointDto> {
    if (input.url !== undefined) {
      this.assertSafeUrl(input.url);
    }

    const updated = await this.repo.updateWebhookEndpoint(id, {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.url !== undefined ? { url: input.url.trim() } : {}),
      ...(input.events !== undefined ? { events: Array.from(new Set(input.events)) } : {}),
      ...(input.is_active !== undefined ? { isActive: input.is_active } : {}),
    });

    if (!updated) {
      throw new AppError('not_found', 'Webhook endpoint not found');
    }

    await this.auditRepo.create({
      actorType: 'user',
      actorId: actor.id,
      action: 'webhook.updated',
      entityType: 'webhook_endpoint',
      entityId: updated.id,
      changes: {
        after: {
          origin: new URL(updated.url).origin,
          is_active: updated.isActive,
          events: updated.events,
        },
      },
    });

    return this.toEndpointDto(updated);
  }

  async deleteEndpoint(actor: AuthenticatedUser, id: string): Promise<{ deleted: true }> {
    const deleted = await this.repo.deleteWebhookEndpoint(id);
    if (!deleted) {
      throw new AppError('not_found', 'Webhook endpoint not found');
    }

    await this.auditRepo.create({
      actorType: 'user',
      actorId: actor.id,
      action: 'webhook.deleted',
      entityType: 'webhook_endpoint',
      entityId: id,
    });

    return { deleted: true };
  }

  async listDeliveries(endpointId: string, limit = 50): Promise<WebhookDeliveryDto[]> {
    const endpoint = await this.repo.findWebhookEndpointById(endpointId);
    if (!endpoint) {
      throw new AppError('not_found', 'Webhook endpoint not found');
    }
    const items = await this.repo.listDeliveriesForEndpoint(endpointId, Math.min(100, limit));
    return items.map((d) => this.toDeliveryDto(d));
  }

  async sendTestPing(endpointId: string): Promise<WebhookDeliveryDto> {
    const endpoint = await this.repo.findWebhookEndpointById(endpointId);
    if (!endpoint) {
      throw new AppError('not_found', 'Webhook endpoint not found');
    }
    const delivery = await this.repo.createWebhookDelivery({
      endpointId: endpoint.id,
      deliveryId: `whd_${randomUUID()}`,
      eventType: 'webhook.test',
      payload: {
        event: 'webhook.test',
        endpoint_id: endpoint.id,
        timestamp: new Date().toISOString(),
        message: 'KConnect outbound webhook connectivity verification',
      },
      maxAttempts: 1,
    });
    const updated = await this.attemptDelivery(endpoint, delivery);
    return this.toDeliveryDto(updated);
  }

  async dispatchEvent(eventType: WebhookEventType, data: Record<string, unknown>): Promise<void> {
    const endpoints = await this.repo.findActiveEndpointsForEvent(eventType);
    if (endpoints.length === 0) return;

    const envelope: Record<string, unknown> = {
      event: eventType,
      timestamp: new Date().toISOString(),
      data: Object.fromEntries(
        Object.entries(data).map(([key, value]) => [
          key.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase()),
          value,
        ]),
      ),
    };

    for (const endpoint of endpoints) {
      try {
        const delivery = await this.repo.createWebhookDelivery({
          endpointId: endpoint.id,
          deliveryId: `whd_${randomUUID()}`,
          eventType,
          payload: envelope,
          maxAttempts: DEFAULT_MAX_ATTEMPTS,
        });
        await this.attemptDelivery(endpoint, delivery);
      } catch (err) {
        this.logger.error(
          { err, endpointId: endpoint.id, eventType },
          'Outbound webhook dispatch error',
        );
      }
    }
  }

  async processDueRetries(now: Date = new Date()): Promise<number> {
    let processed = 0;

    while (processed < 50) {
      const attemptTime = new Date(Math.max(now.getTime(), Date.now()));
      const delivery = await this.repo.claimDueDelivery(
        now,
        new Date(attemptTime.getTime() + 30_000),
      );
      if (!delivery) break;
      const endpoint = await this.repo.findWebhookEndpointById(delivery.endpointId);
      if (!endpoint || !endpoint.isActive) {
        await this.repo.updateWebhookDelivery(delivery.id, {
          status: 'failed',
          attemptCount: delivery.attemptCount,
          responseStatus: delivery.responseStatus,
          errorMessage: 'Endpoint disabled or deleted',
          nextRetryAt: null,
          deliveredAt: null,
        });
        processed++;
        continue;
      }

      await this.attemptDelivery(endpoint, delivery, attemptTime);
      processed++;
    }

    return processed;
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_CREATED)
  onTicketCreated(payload: Record<string, unknown>): Promise<void> {
    return this.dispatchEvent('ticket.created', payload);
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_UPDATED)
  onTicketUpdated(payload: Record<string, unknown>): Promise<void> {
    return this.dispatchEvent('ticket.updated', payload);
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_STATUS_CHANGED)
  onTicketStatusChanged(payload: Record<string, unknown>): Promise<void> {
    return this.dispatchEvent('ticket.status_changed', payload);
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_ASSIGNED)
  onTicketAssigned(payload: Record<string, unknown>): Promise<void> {
    return this.dispatchEvent('ticket.assigned', payload);
  }

  @OnEvent(DOMAIN_EVENTS.MESSAGE_CREATED)
  onMessageCreated(payload: Record<string, unknown>): Promise<void> {
    if (payload.isInternal || payload.is_internal || payload.type === 'note')
      return Promise.resolve();
    return this.dispatchEvent('message.created', payload);
  }

  @OnEvent(DOMAIN_EVENTS.SLA_AT_RISK)
  onSlaAtRisk(payload: Record<string, unknown>): Promise<void> {
    return this.dispatchEvent('sla.at_risk', payload);
  }

  @OnEvent(DOMAIN_EVENTS.SLA_BREACHED)
  onSlaBreached(payload: Record<string, unknown>): Promise<void> {
    return this.dispatchEvent('sla.breached', payload);
  }

  private assertSafeUrl(url: string): void {
    const check = validateSsrfSafeWebhookUrl(url);
    if (!check.ok) {
      throw new AppError('business_rule_violated', check.reason);
    }
  }

  private async attemptDelivery(
    endpoint: WebhookEndpointEntity,
    delivery: WebhookDeliveryEntity,
    now: Date = new Date(),
  ): Promise<WebhookDeliveryEntity> {
    const nextAttempt = delivery.attemptCount + 1;
    const urlCheck = validateSsrfSafeWebhookUrl(endpoint.url);
    if (!urlCheck.ok) {
      const blocked = await this.repo.updateWebhookDelivery(delivery.id, {
        status: 'failed',
        attemptCount: nextAttempt,
        responseStatus: null,
        errorMessage: `SSRF guard blocked URL: ${urlCheck.reason}`,
        nextRetryAt: null,
        deliveredAt: null,
      });
      return blocked ?? delivery;
    }

    let res: WebhookDispatchResponse;
    try {
      const secret = decryptSecret(endpoint.secretEncrypted, this.config.get('APP_ENCRYPTION_KEY'));
      const body = JSON.stringify(delivery.payload);
      const signature = computeOutboundWebhookSignature(secret, body);

      res = await this.httpClient.post({
        url: endpoint.url,
        body,
        timeoutMs: DISPATCH_TIMEOUT_MS,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'KConnect-Webhooks/1.0',
          'X-KConnect-Event': delivery.eventType,
          'X-KConnect-Delivery-Id': delivery.deliveryId,
          'X-KConnect-Timestamp': String(Math.floor(now.getTime() / 1000)),
          'X-KConnect-Signature': signature,
        },
      });
    } catch {
      res = { ok: false, status: 0, errorMessage: 'Webhook dispatch failed' };
    }
    if (res.ok) {
      const delivered = await this.repo.updateWebhookDelivery(delivery.id, {
        status: 'delivered',
        attemptCount: nextAttempt,
        responseStatus: res.status,
        errorMessage: null,
        nextRetryAt: null,
        deliveredAt: now,
      });
      return delivered ?? delivery;
    }

    const canRetry = nextAttempt < delivery.maxAttempts;
    const nextRetryAt = canRetry
      ? new Date(now.getTime() + computeWebhookRetryDelayMs(nextAttempt))
      : null;

    const updated = await this.repo.updateWebhookDelivery(delivery.id, {
      status: canRetry ? 'pending' : 'failed',
      attemptCount: nextAttempt,
      responseStatus: res.status || null,
      errorMessage: res.errorMessage ?? `HTTP ${res.status}`,
      nextRetryAt,
      deliveredAt: null,
    });
    return updated ?? delivery;
  }

  private toEndpointDto(entity: WebhookEndpointEntity): WebhookEndpointDto {
    return {
      id: entity.id,
      name: entity.name,
      url: entity.url,
      events: entity.events,
      is_active: entity.isActive,
      created_at: entity.createdAt.toISOString(),
      updated_at: entity.updatedAt.toISOString(),
    };
  }

  private toDeliveryDto(entity: WebhookDeliveryEntity): WebhookDeliveryDto {
    return {
      id: entity.id,
      endpoint_id: entity.endpointId,
      delivery_id: entity.deliveryId,
      event_type: entity.eventType,
      status: entity.status,
      attempt_count: entity.attemptCount,
      max_attempts: entity.maxAttempts,
      response_status: entity.responseStatus,
      error_message: entity.errorMessage,
      next_retry_at: entity.nextRetryAt ? entity.nextRetryAt.toISOString() : null,
      delivered_at: entity.deliveredAt ? entity.deliveredAt.toISOString() : null,
      created_at: entity.createdAt.toISOString(),
    };
  }
}
