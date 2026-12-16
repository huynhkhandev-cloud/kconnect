import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  ChannelEmbedSnippetResponse,
  CreateChannelRequest,
  ListChannelsQuery,
  RotateChannelTokenResponse,
  RotateIdentitySecretResponse,
  UpdateChannelRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import { decryptSecret, encryptSecret } from '../../../common/security/encryption.util';
import {
  DEFAULT_WIDGET_SETTINGS,
  isOriginAllowedForChannel,
  mergeWidgetSettings,
  normalizeAllowedOrigins,
  type ChannelEntity,
} from '../domain/channel.entity';
import { CHANNEL_REPOSITORY, type ChannelRepository } from '../domain/channel.repository';

function generatePublicToken(): string {
  return `ch_pub_${randomBytes(16).toString('hex')}`;
}

function generateIdentitySecret(): string {
  return `ch_sec_${randomBytes(24).toString('hex')}`;
}

function summarizeChannelForAudit(channel: ChannelEntity): Record<string, unknown> {
  return {
    name: channel.name,
    type: channel.type,
    allowed_origins: channel.allowedOrigins,
    is_identity_verification_required: channel.isIdentityVerificationRequired,
    requires_consent: channel.requiresConsent,
    default_team_id: channel.defaultTeamId,
    business_hours_id: channel.businessHoursId,
    is_active: channel.isActive,
  };
}

@Injectable()
export class ChannelsService {
  constructor(
    @Inject(CHANNEL_REPOSITORY)
    private readonly channelRepo: ChannelRepository,
    private readonly config: AppConfigService,
    private readonly events: EventEmitter2,
  ) {}

  async listChannels(query: ListChannelsQuery): Promise<ChannelEntity[]> {
    return this.channelRepo.findAll({
      type: query.type,
      isActive: query.is_active,
    });
  }

  async getChannelById(id: string): Promise<ChannelEntity> {
    const channel = await this.channelRepo.findById(id);
    if (!channel) {
      throw new AppError('not_found', 'Channel not found');
    }
    return channel;
  }

  async findActiveByPublicToken(publicToken: string): Promise<ChannelEntity | null> {
    return this.channelRepo.findActiveByPublicToken(publicToken);
  }

  decryptIdentitySecret(channel: ChannelEntity): string | null {
    if (!channel.identitySecretEncrypted) {
      return null;
    }
    return decryptSecret(channel.identitySecretEncrypted, this.config.get('APP_ENCRYPTION_KEY'));
  }

  decryptChannelConfig(channel: ChannelEntity): Record<string, unknown> {
    const encrypted = channel.config?._encrypted;
    if (typeof encrypted !== 'string' || !encrypted) {
      return {};
    }
    const rawJson = decryptSecret(encrypted, this.config.get('APP_ENCRYPTION_KEY'));
    const parsed: unknown = JSON.parse(rawJson);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  }

  isOriginAllowed(channel: ChannelEntity, origin: string | undefined | null): boolean {
    return isOriginAllowedForChannel(channel, origin);
  }

  async createChannel(
    actor: AuthenticatedUser,
    input: CreateChannelRequest,
    auditCtx: HttpAuditContext,
  ): Promise<ChannelEntity> {
    const encryptionKey = this.config.get('APP_ENCRYPTION_KEY');
    const identitySecret = generateIdentitySecret();
    const identitySecretEncrypted = encryptSecret(identitySecret, encryptionKey);

    const encryptedConfig =
      input.config && Object.keys(input.config).length > 0
        ? { _encrypted: encryptSecret(JSON.stringify(input.config), encryptionKey) }
        : {};

    const channel = await this.channelRepo.create({
      name: input.name,
      type: input.type,
      publicToken: generatePublicToken(),
      identitySecretEncrypted,
      allowedOrigins: normalizeAllowedOrigins(input.allowed_origins),
      isIdentityVerificationRequired: input.is_identity_verification_required,
      requiresConsent: input.requires_consent,
      defaultTeamId: input.default_team_id,
      businessHoursId: input.business_hours_id,
      widgetSettings: mergeWidgetSettings(DEFAULT_WIDGET_SETTINGS, input.widget_settings),
      config: encryptedConfig,
      isActive: input.is_active,
    });

    this.emitAudit(actor, 'channel.created', channel.id, auditCtx, {
      after: summarizeChannelForAudit(channel),
    });

    return channel;
  }

  async updateChannel(
    actor: AuthenticatedUser,
    id: string,
    patch: UpdateChannelRequest,
    auditCtx: HttpAuditContext,
  ): Promise<ChannelEntity> {
    if (
      actor.supportSessionId &&
      (patch.config !== undefined || patch.is_identity_verification_required !== undefined)
    ) {
      throw new AppError(
        'forbidden',
        'Support sessions cannot change channel credentials or identity verification',
      );
    }
    const existing = await this.getChannelById(id);
    const encryptionKey = this.config.get('APP_ENCRYPTION_KEY');

    const nextConfig =
      patch.config !== undefined
        ? Object.keys(patch.config).length > 0
          ? { _encrypted: encryptSecret(JSON.stringify(patch.config), encryptionKey) }
          : {}
        : undefined;

    const updated = await this.channelRepo.update(id, {
      name: patch.name,
      allowedOrigins:
        patch.allowed_origins !== undefined
          ? normalizeAllowedOrigins(patch.allowed_origins)
          : undefined,
      isIdentityVerificationRequired: patch.is_identity_verification_required,
      requiresConsent: patch.requires_consent,
      defaultTeamId: patch.default_team_id,
      businessHoursId: patch.business_hours_id,
      widgetSettings:
        patch.widget_settings !== undefined
          ? mergeWidgetSettings(existing.widgetSettings, patch.widget_settings)
          : undefined,
      config: nextConfig,
      isActive: patch.is_active,
    });

    if (!updated) {
      throw new AppError('not_found', 'Channel not found');
    }

    this.emitAudit(actor, 'channel.updated', updated.id, auditCtx, {
      before: summarizeChannelForAudit(existing),
      after: summarizeChannelForAudit(updated),
    });

    return updated;
  }

  async deleteChannel(
    actor: AuthenticatedUser,
    id: string,
    auditCtx: HttpAuditContext,
  ): Promise<{ deleted: true }> {
    const existing = await this.getChannelById(id);
    const deleted = await this.channelRepo.softDelete(id, new Date());
    if (!deleted) {
      throw new AppError('not_found', 'Channel not found');
    }

    this.emitAudit(actor, 'channel.deleted', existing.id, auditCtx, {
      before: summarizeChannelForAudit(existing),
    });

    return { deleted: true };
  }

  async rotatePublicToken(
    actor: AuthenticatedUser,
    id: string,
    auditCtx: HttpAuditContext,
  ): Promise<RotateChannelTokenResponse> {
    const existing = await this.getChannelById(id);
    const nextToken = generatePublicToken();
    const updated = await this.channelRepo.rotatePublicToken(existing.id, nextToken);
    if (!updated) {
      throw new AppError('not_found', 'Channel not found');
    }

    this.emitAudit(actor, 'channel.public_token_rotated', updated.id, auditCtx, {
      before: { public_token_prefix: existing.publicToken.slice(0, 12) },
      after: { public_token_prefix: updated.publicToken.slice(0, 12) },
    });

    return {
      id: updated.id,
      public_token: updated.publicToken,
    };
  }

  async rotateIdentitySecret(
    actor: AuthenticatedUser,
    id: string,
    auditCtx: HttpAuditContext,
  ): Promise<RotateIdentitySecretResponse> {
    const existing = await this.getChannelById(id);
    const nextSecret = generateIdentitySecret();
    const encrypted = encryptSecret(nextSecret, this.config.get('APP_ENCRYPTION_KEY'));
    const updated = await this.channelRepo.rotateIdentitySecret(existing.id, encrypted);
    if (!updated) {
      throw new AppError('not_found', 'Channel not found');
    }

    this.emitAudit(actor, 'channel.identity_secret_rotated', updated.id, auditCtx, {
      after: { rotated: true },
    });

    // Returned ONCE to the caller; never exposed in subsequent GET calls.
    return {
      id: updated.id,
      identity_secret: nextSecret,
    };
  }

  async getEmbedSnippet(id: string): Promise<ChannelEmbedSnippetResponse> {
    const channel = await this.getChannelById(id);
    const apiBase = this.config.get('API_PUBLIC_URL').replace(/\/+$/, '');
    const scriptUrl = `${apiBase}/widget/v1/loader.js`;
    const snippet = [
      '<script>',
      '  window.kconnectSettings = {',
      `    channel_token: ${JSON.stringify(channel.publicToken)},`,
      `    locale: ${JSON.stringify(channel.widgetSettings.locale_default)},`,
      `    position: ${JSON.stringify(channel.widgetSettings.position)}`,
      '  };',
      '</script>',
      `<script async src=${JSON.stringify(scriptUrl)}></script>`,
    ].join('\n');

    return {
      channel_id: channel.id,
      public_token: channel.publicToken,
      script_url: scriptUrl,
      snippet,
    };
  }

  private emitAudit(
    actor: AuthenticatedUser,
    action: string,
    entityId: string,
    auditCtx: HttpAuditContext,
    changes?: AuditRecordEvent['changes'],
  ): void {
    const event: AuditRecordEvent = {
      actorType: 'user',
      actorId: actor.id,
      action,
      entityType: 'channel',
      entityId,
      changes,
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    };
    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, event);
  }
}
