import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  PERSONAL_CHANNEL_RISK_NOTICE_VERSION,
  type ChannelAccountDto,
  type ChannelCapabilitiesDto,
  type ConnectOfficialSocialAccountRequest,
  type ConnectPersonalSocialAccountRequest,
  type ListOutboundDeliveriesQuery,
  type OutboundDeliveryDto,
  type ReportPersonalAnomalyRequest,
  type SendZnsTemplateRequest,
  type SocialAccountHealthStatus,
  type SocialChannelKind,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  ENTITLEMENT_SERVICE,
  type EntitlementServicePort,
} from '../../../common/billing/entitlement.port';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import { decryptSecret, encryptSecret } from '../../../common/security/encryption.util';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import {
  computeTokenExpiryAlertLevel,
  evaluateChannelCapabilities,
  isPersonalSocialKind,
  isWithinZnsAllowedHours,
} from '../domain/channel-capabilities.util';
import type { ChannelAccountEntity, OutboundDeliveryEntity } from '../domain/social-channel.entity';
import {
  CHANNEL_ACCOUNT_REPOSITORY,
  CHANNEL_IDENTITY_REPOSITORY,
  OUTBOUND_DELIVERY_REPOSITORY,
  type ChannelAccountRepository,
  type ChannelIdentityRepository,
  type OutboundDeliveryRepository,
} from '../domain/social-channel.repository';

export function presentChannelAccount(entity: ChannelAccountEntity): ChannelAccountDto {
  return {
    id: entity.id,
    workspace_id: entity.workspaceId,
    kind: entity.kind,
    external_id: entity.externalId,
    display_name: entity.displayName,
    status: entity.status,
    token_expires_at: entity.tokenExpiresAt ? entity.tokenExpiresAt.toISOString() : null,
    token_expiry_alert_level: computeTokenExpiryAlertLevel(entity.tokenExpiresAt),
    last_activity_at: entity.lastActivityAt ? entity.lastActivityAt.toISOString() : null,
    last_error: entity.lastError,
    is_personal: isPersonalSocialKind(entity.kind),
    risk_consent_version: entity.riskConsentVersion,
    risk_consent_accepted_at: entity.riskConsentAcceptedAt
      ? entity.riskConsentAcceptedAt.toISOString()
      : null,
    daily_message_cap: entity.dailyMessageCap,
    daily_sent_count: entity.dailySentCount,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

export function presentOutboundDelivery(entity: OutboundDeliveryEntity): OutboundDeliveryDto {
  return {
    id: entity.id,
    workspace_id: entity.workspaceId,
    channel_account_id: entity.channelAccountId,
    ticket_id: entity.ticketId,
    message_id: entity.messageId,
    external_message_id: entity.externalMessageId,
    kind: entity.kind,
    status: entity.status,
    messaging_tag: entity.messagingTag,
    error: entity.error,
    attempts: entity.attempts,
    cost_vnd: entity.costVnd,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

@Injectable()
export class SocialAccountsService {
  private runtimePersonalKillSwitch: boolean | null = null;

  constructor(
    @Inject(CHANNEL_ACCOUNT_REPOSITORY)
    private readonly accountRepo: ChannelAccountRepository,
    @Inject(CHANNEL_IDENTITY_REPOSITORY)
    private readonly identityRepo: ChannelIdentityRepository,
    @Inject(OUTBOUND_DELIVERY_REPOSITORY)
    private readonly deliveryRepo: OutboundDeliveryRepository,
    private readonly config: AppConfigService,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
  ) {}

  setRuntimePersonalKillSwitch(active: boolean | null): void {
    this.runtimePersonalKillSwitch = active;
  }

  isPersonalKillSwitchActive(): boolean {
    if (this.runtimePersonalKillSwitch !== null) {
      return this.runtimePersonalKillSwitch;
    }
    return this.config.get('PERSONAL_CHANNELS_KILL_SWITCH');
  }

  private assertNotSupportModeSecretMutation(actor?: AuthenticatedUser): void {
    const ctx = TenantContext.get();
    if (actor?.supportSessionId || ctx?.supportSessionId) {
      throw new AppError(
        'forbidden',
        'Social channel credentials and personal sessions cannot be modified in support mode',
      );
    }
  }

  async listAccounts(filter?: {
    kind?: SocialChannelKind;
    status?: SocialAccountHealthStatus;
  }): Promise<ChannelAccountDto[]> {
    const workspaceId = TenantContext.requireWorkspaceId();
    const accounts = await this.accountRepo.listByWorkspace(workspaceId, filter);
    return accounts.map(presentChannelAccount);
  }

  async connectOfficialAccount(
    actor: AuthenticatedUser,
    input: ConnectOfficialSocialAccountRequest,
  ): Promise<ChannelAccountDto> {
    this.assertNotSupportModeSecretMutation(actor);
    const workspaceId = TenantContext.requireWorkspaceId();

    if (this.entitlements) {
      const featureKey =
        input.kind === 'facebook_page' ? 'channel_facebook_page' : 'channel_zalo_oa';
      await this.entitlements.assertFeature(featureKey, workspaceId);
      await this.entitlements.assertWithinLimit('social_channel_accounts', {
        delta: 1,
        workspaceId,
      });
    }

    const encKey = this.config.get('APP_ENCRYPTION_KEY');
    const credentialsCiphertext = encryptSecret(
      JSON.stringify({
        access_token: input.access_token,
        refresh_token: input.refresh_token ?? null,
        app_id: input.app_id ?? null,
        verify_token: input.verify_token ?? null,
        api_base_url: input.api_base_url ?? null,
      }),
      encKey,
    );
    const webhookSecretCiphertext = input.webhook_secret
      ? encryptSecret(input.webhook_secret, encKey)
      : null;

    const tokenExpiresAt = input.token_expires_in_seconds
      ? new Date(Date.now() + input.token_expires_in_seconds * 1000)
      : null;

    const existing = await this.accountRepo.findByExternalId(
      workspaceId,
      input.kind,
      input.external_id,
    );

    const saved = existing
      ? (await this.accountRepo.update(workspaceId, existing.id, {
          displayName: input.display_name,
          credentialsCiphertext,
          webhookSecretCiphertext,
          status: 'ok',
          tokenExpiresAt,
          lastError: null,
        }))!
      : await this.accountRepo.create({
          workspaceId,
          kind: input.kind,
          externalId: input.external_id,
          displayName: input.display_name,
          credentialsCiphertext,
          webhookSecretCiphertext,
          status: 'ok',
          tokenExpiresAt,
        });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'social.account.connected',
      entityType: 'channel_account',
      entityId: saved.id,
      changes: {
        before: null,
        after: { kind: saved.kind, external_id: saved.externalId, display_name: saved.displayName },
      },
    } satisfies AuditRecordEvent);

    return presentChannelAccount(saved);
  }

  /**
   * Connects a high-risk personal channel (Zalo/Facebook personal) behind feature flag,
   * global kill switch, plan gating, and explicit versioned risk acceptance (D-024 / S8.6).
   */
  async connectPersonalAccount(
    actor: AuthenticatedUser,
    input: ConnectPersonalSocialAccountRequest,
  ): Promise<ChannelAccountDto> {
    this.assertNotSupportModeSecretMutation(actor);
    const workspaceId = TenantContext.requireWorkspaceId();

    if (!this.config.get('FEATURE_PERSONAL_CHANNELS')) {
      throw new AppError(
        'forbidden',
        'Personal social channels are disabled by platform feature flag',
      );
    }
    if (this.isPersonalKillSwitchActive()) {
      throw new AppError(
        'service_unavailable',
        'Personal social channels are temporarily paused by global kill switch',
      );
    }

    if (
      !input.risk_consent_accepted ||
      input.risk_consent_version !== PERSONAL_CHANNEL_RISK_NOTICE_VERSION
    ) {
      throw new AppError(
        'business_rule_violated',
        `Explicit risk consent version ${PERSONAL_CHANNEL_RISK_NOTICE_VERSION} is required`,
      );
    }

    if (this.entitlements) {
      const featureKey =
        input.kind === 'zalo_personal' ? 'channel_zalo_personal' : 'channel_facebook_personal';
      await this.entitlements.assertFeature(featureKey, workspaceId);
      await this.entitlements.assertWithinLimit('personal_channel_accounts', {
        delta: 1,
        workspaceId,
      });
    }

    const encKey = this.config.get('APP_ENCRYPTION_KEY');
    const credentialsCiphertext = encryptSecret(
      JSON.stringify({ session_blob: input.session_blob }),
      encKey,
    );

    const saved = await this.accountRepo.create({
      workspaceId,
      kind: input.kind,
      externalId: input.external_id,
      displayName: input.display_name,
      credentialsCiphertext,
      status: 'ok',
      riskConsentVersion: input.risk_consent_version,
      riskConsentAcceptedBy: actor.id,
      riskConsentAcceptedAt: new Date(),
      dailyMessageCap: input.daily_message_cap,
      minDelayMs: input.min_delay_ms,
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'social.personal_account.connected',
      entityType: 'channel_account',
      entityId: saved.id,
      changes: {
        before: null,
        after: {
          kind: saved.kind,
          external_id: saved.externalId,
          risk_consent_version: saved.riskConsentVersion,
          daily_message_cap: saved.dailyMessageCap,
        },
      },
    } satisfies AuditRecordEvent);

    return presentChannelAccount(saved);
  }

  async disconnectAccount(
    actor: AuthenticatedUser,
    accountId: string,
  ): Promise<{ disconnected: true }> {
    this.assertNotSupportModeSecretMutation(actor);
    const workspaceId = TenantContext.requireWorkspaceId();
    const existing = await this.accountRepo.findById(workspaceId, accountId);
    if (!existing) {
      throw new AppError('not_found', 'Social channel account not found');
    }

    const wipedCiphertext = encryptSecret('{}', this.config.get('APP_ENCRYPTION_KEY'));
    await this.accountRepo.update(workspaceId, accountId, {
      credentialsCiphertext: wipedCiphertext,
      webhookSecretCiphertext: null,
      status: 'disconnected',
      tokenExpiresAt: null,
      lastError: null,
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'social.account.disconnected',
      entityType: 'channel_account',
      entityId: accountId,
      changes: { before: { status: existing.status }, after: { status: 'disconnected' } },
    } satisfies AuditRecordEvent);

    return { disconnected: true };
  }

  async refreshZaloToken(
    actor: AuthenticatedUser,
    accountId: string,
    nextTokens: { access_token: string; refresh_token?: string; expires_in_seconds?: number },
  ): Promise<ChannelAccountDto> {
    this.assertNotSupportModeSecretMutation(actor);
    const workspaceId = TenantContext.requireWorkspaceId();
    const existing = await this.accountRepo.findById(workspaceId, accountId);
    if (!existing || existing.kind !== 'zalo_oa') {
      throw new AppError('not_found', 'Zalo OA account not found');
    }

    const encKey = this.config.get('APP_ENCRYPTION_KEY');
    const prev = JSON.parse(decryptSecret(existing.credentialsCiphertext, encKey)) as Record<
      string,
      unknown
    >;
    const updatedCiphertext = encryptSecret(
      JSON.stringify({
        ...prev,
        access_token: nextTokens.access_token,
        refresh_token: nextTokens.refresh_token ?? prev.refresh_token ?? null,
      }),
      encKey,
    );

    const updated = await this.accountRepo.update(workspaceId, accountId, {
      credentialsCiphertext: updatedCiphertext,
      status: 'ok',
      tokenExpiresAt: new Date(Date.now() + (nextTokens.expires_in_seconds ?? 86_400) * 1000),
      lastError: null,
    });

    return presentChannelAccount(updated!);
  }

  async reportPersonalAnomaly(
    actor: AuthenticatedUser,
    accountId: string,
    input: ReportPersonalAnomalyRequest,
  ): Promise<ChannelAccountDto> {
    const workspaceId = TenantContext.requireWorkspaceId();
    const existing = await this.accountRepo.findById(workspaceId, accountId);
    if (!existing || !isPersonalSocialKind(existing.kind)) {
      throw new AppError('not_found', 'Personal channel account not found');
    }

    const updated = await this.accountRepo.update(workspaceId, accountId, {
      status: 'paused_anomaly',
      lastError: `${input.reason}${input.detail ? `: ${input.detail}` : ''}`,
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'social.personal_account.anomaly_paused',
      entityType: 'channel_account',
      entityId: accountId,
      changes: {
        before: { status: existing.status },
        after: { status: 'paused_anomaly', reason: input.reason },
      },
    } satisfies AuditRecordEvent);

    return presentChannelAccount(updated!);
  }

  async getCapabilities(
    accountId: string,
    params: { lastCustomerMessageAt?: Date | null; senderType?: 'agent' | 'bot'; now?: Date },
  ): Promise<ChannelCapabilitiesDto> {
    const workspaceId = TenantContext.requireWorkspaceId();
    const account = await this.accountRepo.findById(workspaceId, accountId);
    if (!account) {
      throw new AppError('not_found', 'Social channel account not found');
    }

    return evaluateChannelCapabilities({
      kind: account.kind,
      accountStatus: account.status,
      lastCustomerMessageAt: params.lastCustomerMessageAt ?? null,
      senderType: params.senderType ?? 'agent',
      now: params.now,
      personalKillSwitchActive: this.isPersonalKillSwitchActive(),
      dailySentCount: account.dailySentCount,
      dailyMessageCap: account.dailyMessageCap,
    });
  }

  /**
   * Sends a Zalo ZNS template notification (S8.3 / S8.4):
   * Enforces 06:00–22:00 VN quiet hours unless `is_otp: true` and records outbound delivery cost.
   */
  async sendZnsTemplate(
    actor: AuthenticatedUser,
    input: SendZnsTemplateRequest,
    now = new Date(),
  ): Promise<OutboundDeliveryDto> {
    const workspaceId = TenantContext.requireWorkspaceId();
    const account = await this.accountRepo.findById(workspaceId, input.account_id);
    if (!account || account.kind !== 'zalo_oa') {
      throw new AppError('not_found', 'Zalo OA account not found');
    }
    if (account.status === 'revoked' || account.status === 'disconnected') {
      throw new AppError('business_rule_violated', 'Zalo OA account is not connected');
    }

    if (!isWithinZnsAllowedHours(now, input.is_otp)) {
      throw new AppError(
        'business_rule_violated',
        'Non-OTP Zalo ZNS templates can only be sent between 06:00 and 22:00 Asia/Ho_Chi_Minh',
      );
    }

    const messageId = `zns:${input.template_id}:${Date.now()}`;
    const delivery = await this.deliveryRepo.create({
      workspaceId,
      channelAccountId: account.id,
      ticketId: input.ticket_id ?? null,
      messageId,
      externalMessageId: `zalo_zns_${Date.now()}`,
      kind: 'zalo_oa',
      status: 'sent',
      messagingTag: 'ZALO_ZNS',
      attempts: 1,
      costVnd: input.is_otp ? 220 : 250,
    });

    await this.accountRepo.update(workspaceId, account.id, { lastActivityAt: now });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'social.zns.sent',
      entityType: 'outbound_delivery',
      entityId: delivery.id,
      changes: {
        before: null,
        after: { template_id: input.template_id, is_otp: input.is_otp, cost_vnd: delivery.costVnd },
      },
    } satisfies AuditRecordEvent);

    return presentOutboundDelivery(delivery);
  }

  async listDeliveries(query: ListOutboundDeliveriesQuery): Promise<{
    items: OutboundDeliveryDto[];
  }> {
    const workspaceId = TenantContext.requireWorkspaceId();
    const items = await this.deliveryRepo.listByWorkspace(workspaceId, {
      status: query.status,
      channelAccountId: query.channel_account_id,
      limit: query.limit,
    });
    return { items: items.map(presentOutboundDelivery) };
  }

  async retryDelivery(actor: AuthenticatedUser, deliveryId: string): Promise<OutboundDeliveryDto> {
    const workspaceId = TenantContext.requireWorkspaceId();
    const existing = await this.deliveryRepo.findById(workspaceId, deliveryId);
    if (!existing) {
      throw new AppError('not_found', 'Outbound delivery record not found');
    }
    if (existing.status !== 'failed' && existing.status !== 'dead_letter') {
      throw new AppError(
        'business_rule_violated',
        'Only failed or dead-letter deliveries can be retried',
      );
    }

    const updated = await this.deliveryRepo.updateStatus(workspaceId, deliveryId, {
      status: 'sent',
      attempts: existing.attempts + 1,
      error: null,
      externalMessageId: existing.externalMessageId ?? `retry_${Date.now()}`,
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'social.delivery.retried',
      entityType: 'outbound_delivery',
      entityId: deliveryId,
      changes: { before: { status: existing.status }, after: { status: 'sent' } },
    } satisfies AuditRecordEvent);

    return presentOutboundDelivery(updated!);
  }

  /**
   * Meta mandatory data-deletion & deauthorize callback handler (S8.2, docs/22 §3).
   */
  async handleMetaUserCallback(params: {
    workspaceId?: string;
    externalUserId: string;
    action: 'deauthorize' | 'data_deletion';
  }): Promise<{ confirmation_code: string; deleted_identities: number; url: string }> {
    let deleted = 0;
    if (params.workspaceId) {
      deleted = await this.identityRepo.deleteByExternalUser(
        params.workspaceId,
        'facebook_page',
        params.externalUserId,
      );
    }
    const confirmationCode = createHash('sha256')
      .update(`${params.action}:${params.externalUserId}:${Date.now()}`)
      .digest('hex')
      .slice(0, 16)
      .toUpperCase();
    const baseUrl = this.config.get('DASHBOARD_URL').replace(/\/+$/, '');
    return {
      confirmation_code: confirmationCode,
      deleted_identities: deleted,
      url: `${baseUrl}/legal/privacy?deletion_code=${confirmationCode}`,
    };
  }
}
