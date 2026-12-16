import { Inject, Injectable } from '@nestjs/common';
import type { ApiTokenDto, CreateApiTokenInput, CreateApiTokenResponse } from '@kconnect/shared';
import {
  isApiToken,
  type ApiTokenLookupPort,
  type AuthenticatedApiToken,
} from '../../../common/auth/api-token-lookup.port';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import { AUDIT_LOG_REPOSITORY, type AuditLogRepository } from '../../audit';
import type { ApiTokenEntity } from '../domain/integrations.entity';
import {
  INTEGRATIONS_REPOSITORY,
  type IntegrationsRepository,
} from '../domain/integrations.repository';
import { generateApiTokenValue, hashApiToken } from '../domain/webhook-security.util';

@Injectable()
export class ApiTokensService implements ApiTokenLookupPort {
  constructor(
    @Inject(INTEGRATIONS_REPOSITORY)
    private readonly repo: IntegrationsRepository,
    @Inject(AUDIT_LOG_REPOSITORY)
    private readonly auditRepo: AuditLogRepository,
  ) {}

  async listTokens(): Promise<ApiTokenDto[]> {
    const tokens = await this.repo.listApiTokens();
    return tokens.map((t) => this.toDto(t));
  }

  async createToken(
    actor: AuthenticatedUser,
    input: CreateApiTokenInput,
  ): Promise<CreateApiTokenResponse> {
    const { plainToken, tokenPrefix, tokenHash } = generateApiTokenValue();
    const expiresAt =
      input.expires_in_days && input.expires_in_days > 0
        ? new Date(Date.now() + input.expires_in_days * 86_400_000)
        : null;

    const uniqueScopes = Array.from(new Set(input.scopes));
    const created = await this.repo.createApiToken({
      name: input.name.trim(),
      tokenPrefix,
      tokenHash,
      scopes: uniqueScopes,
      createdByUserId: actor.id,
      expiresAt,
    });

    await this.auditRepo.create({
      actorType: 'user',
      actorId: actor.id,
      action: 'api_token.created',
      entityType: 'api_token',
      entityId: created.id,
      changes: {
        after: { name: created.name, prefix: created.tokenPrefix, scopes: created.scopes },
      },
    });

    return {
      ...this.toDto(created),
      plain_token: plainToken,
    };
  }

  async revokeToken(actor: AuthenticatedUser, id: string): Promise<ApiTokenDto> {
    const updated = await this.repo.revokeApiToken(id, new Date());
    if (!updated) {
      throw new AppError('not_found', 'API token not found');
    }

    await this.auditRepo.create({
      actorType: 'user',
      actorId: actor.id,
      action: 'api_token.revoked',
      entityType: 'api_token',
      entityId: updated.id,
      changes: { after: { revoked_at: updated.revokedAt?.toISOString() ?? null } },
    });

    return this.toDto(updated);
  }

  async authenticateRawToken(rawToken: string): Promise<AuthenticatedApiToken | null> {
    if (!isApiToken(rawToken)) return null;
    const tokenHash = hashApiToken(rawToken);
    const token = await this.repo.findApiTokenByHash(tokenHash);
    if (!token) return null;
    if (token.revokedAt) return null;
    if (token.expiresAt && token.expiresAt.getTime() <= Date.now()) return null;

    await this.repo.touchApiTokenLastUsed(token.id, new Date());

    return {
      id: token.id,
      workspaceId: token.workspaceId,
      name: token.name,
      scopes: token.scopes,
      createdByUserId: token.createdByUserId,
    };
  }

  private toDto(entity: ApiTokenEntity): ApiTokenDto {
    return {
      id: entity.id,
      name: entity.name,
      token_prefix: entity.tokenPrefix,
      scopes: entity.scopes,
      expires_at: entity.expiresAt ? entity.expiresAt.toISOString() : null,
      revoked_at: entity.revokedAt ? entity.revokedAt.toISOString() : null,
      last_used_at: entity.lastUsedAt ? entity.lastUsedAt.toISOString() : null,
      created_at: entity.createdAt.toISOString(),
    };
  }
}
