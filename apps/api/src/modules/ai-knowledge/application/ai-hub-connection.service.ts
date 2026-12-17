import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import type {
  AiSettingsResponse,
  ConnectHubRequest,
  UpdateAiSettingsRequest,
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
  type EntitlementsChangedEvent,
} from '../../../common/events/domain-events.constants';
import { decryptSecret, encryptSecret } from '../../../common/security/encryption.util';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../../workspaces';
import { DEFAULT_AI_GUARDRAILS, type AiSettingsEntity } from '../domain/ai-knowledge.entity';
import {
  AI_SETTINGS_REPOSITORY,
  KNOWLEDGE_DOCUMENT_REPOSITORY,
  type AiSettingsRepository,
  type KnowledgeDocumentRepository,
} from '../domain/ai-knowledge.repository';
import { extractKeyLast4 } from '../domain/hub-ssrf-guard.util';
import {
  KNOWLEDGE_PROVIDER,
  type HubCredentials,
  type KnowledgeProvider,
} from '../domain/knowledge-provider.port';

export function presentAiSettings(entity: AiSettingsEntity): AiSettingsResponse {
  // Never serialize keyCiphertext (docs/21 §5)
  return {
    id: entity.id,
    workspace_id: entity.workspaceId,
    mode: entity.mode,
    channels: entity.channels,
    provider: entity.provider,
    hub: {
      base_url: entity.hub.baseUrl,
      org_id: entity.hub.orgId,
      key_last4: entity.hub.keyLast4,
      connected: Boolean(entity.hub.keyCiphertext && entity.hub.orgId),
      status: entity.hub.status,
      last_checked_at: entity.hub.lastCheckedAt ? entity.hub.lastCheckedAt.toISOString() : null,
      last_error: entity.hub.lastError,
      warnings: entity.hub.warnings,
    },
    guardrails: entity.guardrails,
    updated_by: entity.updatedBy,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

@Injectable()
export class AiHubConnectionService {
  private readonly logger = new Logger(AiHubConnectionService.name);

  constructor(
    @Inject(AI_SETTINGS_REPOSITORY)
    private readonly settingsRepo: AiSettingsRepository,
    @Inject(KNOWLEDGE_DOCUMENT_REPOSITORY)
    private readonly docsRepo: KnowledgeDocumentRepository,
    @Inject(KNOWLEDGE_PROVIDER)
    private readonly knowledgeProvider: KnowledgeProvider,
    private readonly config: AppConfigService,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
    @Optional()
    @Inject(WORKSPACE_REPOSITORY)
    private readonly workspaceRepo?: WorkspaceRepository,
  ) {}

  private requireWorkspaceId(explicit?: string): string {
    return explicit ?? TenantContext.requireWorkspaceId();
  }

  private assertNotSupportModeSecretMutation(actor?: AuthenticatedUser): void {
    const ctx = TenantContext.get();
    if (actor?.supportSessionId || ctx?.supportSessionId) {
      throw new AppError(
        'forbidden',
        'Context Hub credentials cannot be viewed or modified in support mode',
      );
    }
  }

  async getOrCreateSettings(workspaceIdInput?: string): Promise<AiSettingsEntity> {
    const workspaceId = this.requireWorkspaceId(workspaceIdInput);
    const existing = await this.settingsRepo.findByWorkspaceId(workspaceId);
    if (existing) {
      return existing;
    }
    return this.settingsRepo.upsert(workspaceId, {
      mode: 'off',
      channels: [],
      provider: 'context_hub',
      guardrails: { ...DEFAULT_AI_GUARDRAILS },
    });
  }

  async getPublicSettings(
    actor?: AuthenticatedUser,
    workspaceIdInput?: string,
  ): Promise<AiSettingsResponse> {
    const settings = await this.getOrCreateSettings(workspaceIdInput);
    const dto = presentAiSettings(settings);
    // Support mode redaction: hide even key_last4 & base_url if needed? Keep org_id/status, mask key_last4
    if (actor?.supportSessionId || TenantContext.get()?.supportSessionId) {
      dto.hub.key_last4 = dto.hub.connected ? '****' : null;
    }
    return dto;
  }

  async updateSettings(
    actor: AuthenticatedUser,
    input: UpdateAiSettingsRequest,
  ): Promise<AiSettingsResponse> {
    const workspaceId = this.requireWorkspaceId();
    const current = await this.getOrCreateSettings(workspaceId);

    // Gate auto-reply modes on `ai_auto_reply` entitlement and suggest mode on `ai_suggest_replies`
    if (input.mode && input.mode !== 'off' && this.entitlements) {
      if (input.mode === 'auto' || input.mode === 'auto_outside_hours') {
        await this.entitlements.assertFeature('ai_auto_reply', workspaceId);
      } else if (input.mode === 'suggest') {
        await this.entitlements.assertFeature('ai_suggest_replies', workspaceId);
      }
    }

    const updated = await this.settingsRepo.upsert(workspaceId, {
      ...(input.mode !== undefined ? { mode: input.mode } : {}),
      ...(input.channels !== undefined ? { channels: input.channels } : {}),
      ...(input.guardrails !== undefined
        ? { guardrails: { ...current.guardrails, ...input.guardrails } }
        : {}),
      updatedBy: actor.id,
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'ai.settings.updated',
      entityType: 'ai_settings',
      entityId: updated.id,
      changes: {
        before: { mode: current.mode, channels: current.channels },
        after: { mode: updated.mode, channels: updated.channels },
      },
    } satisfies AuditRecordEvent);

    return presentAiSettings(updated);
  }

  async connectHub(
    actor: AuthenticatedUser,
    input: ConnectHubRequest,
  ): Promise<AiSettingsResponse> {
    this.assertNotSupportModeSecretMutation(actor);
    const workspaceId = this.requireWorkspaceId();
    const baseUrl = input.base_url?.trim() || this.config.get('CONTEXT_HUB_BASE_URL');

    const credentials: HubCredentials = {
      workspaceId,
      baseUrl,
      orgId: input.org_id.trim(),
      apiKey: input.api_key.trim(),
    };

    const verification = await this.knowledgeProvider.connect(credentials);
    const keyCiphertext = encryptSecret(credentials.apiKey, this.config.get('APP_ENCRYPTION_KEY'));
    const keyLast4 = extractKeyLast4(credentials.apiKey);

    const updated = await this.settingsRepo.upsert(workspaceId, {
      provider: input.mode === 'managed' ? 'managed_context_hub' : 'context_hub',
      hub: {
        baseUrl,
        orgId: credentials.orgId,
        keyCiphertext,
        keyLast4,
        status: verification.ok ? 'ok' : 'error',
        lastCheckedAt: new Date(),
        lastError: verification.ok ? null : (verification.error ?? 'Connection check failed'),
        warnings: verification.warnings,
      },
      updatedBy: actor.id,
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'ai.hub.connected',
      entityType: 'ai_settings',
      entityId: updated.id,
      changes: {
        before: null,
        after: {
          org_id: credentials.orgId,
          key_last4: keyLast4,
          status: updated.hub.status,
          warnings: verification.warnings,
        },
      },
    } satisfies AuditRecordEvent);

    return presentAiSettings(updated);
  }

  /**
   * Managed-mode provisioning flow (T7.6.4): automatically provisions a dedicated Context Hub org
   * for this workspace using `CONTEXT_HUB_PROVISIONING_TOKEN` and stores its encrypted org key.
   */
  async provisionManagedHub(actor: AuthenticatedUser): Promise<AiSettingsResponse> {
    this.assertNotSupportModeSecretMutation(actor);
    const workspaceId = this.requireWorkspaceId();
    if (!this.knowledgeProvider.provisionManagedOrg) {
      throw new AppError('service_unavailable', 'Managed provisioning is not supported');
    }

    const ws = this.workspaceRepo ? await this.workspaceRepo.findWorkspaceById(workspaceId) : null;
    const provisioned = await this.knowledgeProvider.provisionManagedOrg({
      workspaceId,
      workspaceSlug: ws?.slug ?? workspaceId.slice(-8),
    });

    const keyCiphertext = encryptSecret(provisioned.apiKey, this.config.get('APP_ENCRYPTION_KEY'));
    const keyLast4 = extractKeyLast4(provisioned.apiKey);

    const updated = await this.settingsRepo.upsert(workspaceId, {
      provider: 'managed_context_hub',
      hub: {
        baseUrl: provisioned.baseUrl,
        orgId: provisioned.orgId,
        keyCiphertext,
        keyLast4,
        status: 'ok',
        lastCheckedAt: new Date(),
        lastError: null,
        warnings: [],
      },
      updatedBy: actor.id,
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'ai.hub.provisioned_managed',
      entityType: 'ai_settings',
      entityId: updated.id,
      changes: { before: null, after: { org_id: provisioned.orgId, key_last4: keyLast4 } },
    } satisfies AuditRecordEvent);

    return presentAiSettings(updated);
  }

  async disconnectHub(
    actor: AuthenticatedUser,
  ): Promise<{ disconnected: true; docs_marked_pending: number }> {
    this.assertNotSupportModeSecretMutation(actor);
    const workspaceId = this.requireWorkspaceId();
    const current = await this.getOrCreateSettings(workspaceId);

    await this.settingsRepo.upsert(workspaceId, {
      mode: 'off',
      hub: {
        baseUrl: null,
        orgId: null,
        keyCiphertext: null,
        keyLast4: null,
        status: 'unverified',
        lastCheckedAt: null,
        lastError: null,
        warnings: [],
      },
      updatedBy: actor.id,
    });

    const docsMarkedPending = await this.docsRepo.markAllPendingOnDisconnect(workspaceId);

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'ai.hub.disconnected',
      entityType: 'ai_settings',
      entityId: current.id,
      changes: {
        before: { org_id: current.hub.orgId },
        after: { org_id: null, docs_marked_pending: docsMarkedPending },
      },
    } satisfies AuditRecordEvent);

    return { disconnected: true, docs_marked_pending: docsMarkedPending };
  }

  async getDecryptedCredentials(workspaceId: string): Promise<HubCredentials | null> {
    const settings = await this.settingsRepo.findByWorkspaceId(workspaceId);
    if (!settings?.hub.keyCiphertext || !settings.hub.orgId || !settings.hub.baseUrl) {
      return null;
    }
    const apiKey = decryptSecret(settings.hub.keyCiphertext, this.config.get('APP_ENCRYPTION_KEY'));
    return {
      workspaceId,
      baseUrl: settings.hub.baseUrl,
      orgId: settings.hub.orgId,
      apiKey,
    };
  }

  /**
   * Lifecycle downgrade/lapse handler (T7.4.4, docs/21 §7):
   * - If workspace loses `ai_auto_reply`, force `mode` from `auto`/`auto_outside_hours` to `suggest` or `off`.
   * - If document count exceeds `ai_knowledge_docs`, mark excess documents `read_only_plan` (never delete!).
   * - If workspace upgrades, restore `read_only_plan` documents to `pending`.
   */
  @OnEvent(DOMAIN_EVENTS.ENTITLEMENTS_CHANGED)
  async handleEntitlementsChanged(event: EntitlementsChangedEvent): Promise<void> {
    if (!this.entitlements) return;
    try {
      const resolved = await this.entitlements.get(event.workspaceId);
      if (!resolved.enforced) return;

      const settings = await this.settingsRepo.findByWorkspaceId(event.workspaceId);
      if (settings) {
        const allowAuto = resolved.values.ai_auto_reply === true;
        const allowSuggest = resolved.values.ai_suggest_replies === true;
        let nextMode = settings.mode;
        if ((settings.mode === 'auto' || settings.mode === 'auto_outside_hours') && !allowAuto) {
          nextMode = allowSuggest ? 'suggest' : 'off';
        } else if (settings.mode === 'suggest' && !allowSuggest) {
          nextMode = 'off';
        }
        if (nextMode !== settings.mode) {
          await this.settingsRepo.upsert(event.workspaceId, { mode: nextMode });
        }
      }

      const docsLimit = resolved.values.ai_knowledge_docs;
      if (typeof docsLimit === 'number') {
        if (docsLimit === -1) {
          await this.docsRepo.restoreReadOnlyDocuments(event.workspaceId);
        } else {
          const total = await this.docsRepo.countByWorkspace(event.workspaceId);
          if (total > docsLimit) {
            await this.docsRepo.lockExcessDocumentsReadOnly(event.workspaceId, docsLimit);
          } else {
            await this.docsRepo.restoreReadOnlyDocuments(event.workspaceId);
          }
        }
      }
    } catch (err) {
      this.logger.warn(
        { err, workspaceId: event.workspaceId },
        'Failed to reconcile AI settings/documents on entitlements change',
      );
    }
  }
}
