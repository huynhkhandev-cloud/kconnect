import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  slugifyLabel,
  type CreateTagRequest,
  type ListTagsQuery,
  type UpdateTagRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import type { TagEntity } from '../domain/tag.entity';
import { TAG_REPOSITORY, type TagRepository } from '../domain/tag.repository';

@Injectable()
export class TagsService {
  constructor(
    @Inject(TAG_REPOSITORY)
    private readonly repo: TagRepository,
    private readonly events: EventEmitter2,
  ) {}

  async list(query?: ListTagsQuery): Promise<TagEntity[]> {
    return this.repo.findAll({
      q: query?.q,
      includeInactive: query?.include_inactive ?? false,
    });
  }

  async getById(id: string): Promise<TagEntity> {
    const found = await this.repo.findById(id);
    if (!found) {
      throw new AppError('not_found', 'Tag not found');
    }
    return found;
  }

  async create(
    actor: AuthenticatedUser,
    input: CreateTagRequest,
    auditCtx: HttpAuditContext,
  ): Promise<TagEntity> {
    const slug = (input.slug ?? slugifyLabel(input.name)).toLowerCase();
    const existing = await this.repo.findBySlug(slug);
    if (existing) {
      throw new AppError('duplicate_resource', `Tag slug "${slug}" already exists`);
    }

    const created = await this.repo.create({
      name: input.name,
      slug,
      color: input.color ?? '#6366f1',
      isActive: input.is_active ?? true,
    });

    this.emitAudit(actor, 'tag.created', created.id, { after: { ...created } }, auditCtx);
    return created;
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    patch: UpdateTagRequest,
    auditCtx: HttpAuditContext,
  ): Promise<TagEntity> {
    const existing = await this.getById(id);
    const nextSlug = (patch.slug ?? existing.slug).toLowerCase();
    if (nextSlug !== existing.slug) {
      const collision = await this.repo.findBySlug(nextSlug);
      if (collision && collision.id !== id) {
        throw new AppError('duplicate_resource', `Tag slug "${nextSlug}" already exists`);
      }
    }

    const updated = await this.repo.update(id, {
      name: patch.name,
      slug: patch.slug,
      color: patch.color,
      isActive: patch.is_active,
    });
    if (!updated) {
      throw new AppError('not_found', 'Tag not found');
    }

    this.emitAudit(
      actor,
      'tag.updated',
      updated.id,
      { before: { ...existing }, after: { ...updated } },
      auditCtx,
    );
    return updated;
  }

  async remove(
    actor: AuthenticatedUser,
    id: string,
    auditCtx: HttpAuditContext,
  ): Promise<{ deleted: true }> {
    const existing = await this.getById(id);
    await this.repo.softDelete(id, new Date());
    this.emitAudit(actor, 'tag.deleted', id, { before: { ...existing } }, auditCtx);
    return { deleted: true };
  }

  private emitAudit(
    actor: AuthenticatedUser,
    action: string,
    entityId: string,
    changes: { before?: Record<string, unknown>; after?: Record<string, unknown> },
    auditCtx: HttpAuditContext,
  ): void {
    const event: AuditRecordEvent = {
      actorType: 'user',
      actorId: actor.id,
      action,
      entityType: 'tag',
      entityId,
      changes,
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    };
    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, event);
  }
}
