import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  CATEGORY_MAX_DEPTH,
  slugifyLabel,
  type CreateCategoryRequest,
  type ReorderCategoriesRequest,
  type UpdateCategoryRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import { TEAM_REPOSITORY, type TeamRepository } from '../../teams';
import type { CategoryEntity } from '../domain/category.entity';
import { CATEGORY_REPOSITORY, type CategoryRepository } from '../domain/category.repository';

@Injectable()
export class CategoriesService {
  constructor(
    @Inject(CATEGORY_REPOSITORY)
    private readonly repo: CategoryRepository,
    @Inject(TEAM_REPOSITORY)
    private readonly teamRepo: TeamRepository,
    private readonly events: EventEmitter2,
  ) {}

  async list(includeInactive = false): Promise<CategoryEntity[]> {
    return this.repo.findAll(includeInactive);
  }

  async getById(id: string): Promise<CategoryEntity> {
    const found = await this.repo.findById(id);
    if (!found) {
      throw new AppError('not_found', 'Category not found');
    }
    return found;
  }

  async create(
    actor: AuthenticatedUser,
    input: CreateCategoryRequest,
    auditCtx: HttpAuditContext,
  ): Promise<CategoryEntity> {
    const parentId = input.parent_id ?? null;
    let depth = 1;
    if (parentId) {
      const parent = await this.repo.findById(parentId);
      if (!parent) {
        throw new AppError('not_found', 'Parent category not found');
      }
      depth = parent.depth + 1;
      if (depth > CATEGORY_MAX_DEPTH) {
        throw new AppError(
          'business_rule_violated',
          `Category tree depth cannot exceed ${CATEGORY_MAX_DEPTH}`,
        );
      }
    }

    const defaultTeamId = input.default_team_id ?? null;
    if (defaultTeamId) {
      const team = await this.teamRepo.findById(defaultTeamId);
      if (!team) {
        throw new AppError('team_not_found', 'Default team not found');
      }
    }

    const slug = (input.slug ?? slugifyLabel(input.name)).toLowerCase();
    const existing = await this.repo.findByParentAndSlug(parentId, slug);
    if (existing) {
      throw new AppError(
        'duplicate_resource',
        `Category slug "${slug}" already exists under this parent`,
      );
    }

    const created = await this.repo.create({
      name: input.name,
      slug,
      parentId,
      depth,
      defaultTeamId,
      position: input.position ?? 0,
      isActive: input.is_active ?? true,
    });

    this.emitAudit(actor, 'category.created', created.id, { after: { ...created } }, auditCtx);
    return created;
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    patch: UpdateCategoryRequest,
    auditCtx: HttpAuditContext,
  ): Promise<CategoryEntity> {
    const existing = await this.getById(id);

    if (patch.default_team_id !== undefined && patch.default_team_id !== null) {
      const team = await this.teamRepo.findById(patch.default_team_id);
      if (!team) {
        throw new AppError('team_not_found', 'Default team not found');
      }
    }

    const nextParentId = patch.parent_id !== undefined ? patch.parent_id : existing.parentId;
    const nextSlug = (patch.slug ?? existing.slug).toLowerCase();
    let nextDepth = existing.depth;
    let descendantDepthUpdates: Array<{
      id: string;
      parentId: string | null;
      depth: number;
      position: number;
    }> = [];

    if (patch.parent_id !== undefined && patch.parent_id !== existing.parentId) {
      if (nextParentId === id) {
        throw new AppError('business_rule_violated', 'Category cannot be its own parent');
      }
      const all = await this.repo.findAll(true);
      const byId = new Map(all.map((item) => [item.id, item]));

      if (nextParentId !== null) {
        const parent = byId.get(nextParentId);
        if (!parent) {
          throw new AppError('not_found', 'Parent category not found');
        }
        // Cycle detection: walk up from nextParentId
        let cursor: CategoryEntity | undefined = parent;
        while (cursor) {
          if (cursor.id === id) {
            throw new AppError(
              'business_rule_violated',
              'Cannot move a category under one of its descendants',
            );
          }
          cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
        }
        nextDepth = parent.depth + 1;
      } else {
        nextDepth = 1;
      }

      // Compute descendant subtree depths
      const delta = nextDepth - existing.depth;
      const descendants = this.collectDescendants(id, all);
      const maxSubtreeDepth = descendants.reduce(
        (max, node) => Math.max(max, node.depth + delta),
        nextDepth,
      );
      if (maxSubtreeDepth > CATEGORY_MAX_DEPTH) {
        throw new AppError(
          'business_rule_violated',
          `Moving category exceeds maximum depth of ${CATEGORY_MAX_DEPTH}`,
        );
      }

      if (delta !== 0 && descendants.length > 0) {
        descendantDepthUpdates = descendants.map((node) => ({
          id: node.id,
          parentId: node.parentId,
          depth: node.depth + delta,
          position: node.position,
        }));
      }
    }

    if (nextParentId !== existing.parentId || nextSlug !== existing.slug) {
      const collision = await this.repo.findByParentAndSlug(nextParentId, nextSlug);
      if (collision && collision.id !== id) {
        throw new AppError(
          'duplicate_resource',
          `Category slug "${nextSlug}" already exists under this parent`,
        );
      }
    }

    const updated = await this.repo.update(id, {
      name: patch.name,
      slug: patch.slug,
      parentId: patch.parent_id,
      depth: nextDepth,
      defaultTeamId: patch.default_team_id,
      position: patch.position,
      isActive: patch.is_active,
    });
    if (!updated) {
      throw new AppError('not_found', 'Category not found');
    }

    if (descendantDepthUpdates.length > 0) {
      await this.repo.bulkUpdateHierarchy(descendantDepthUpdates);
    }

    this.emitAudit(
      actor,
      'category.updated',
      updated.id,
      { before: { ...existing }, after: { ...updated } },
      auditCtx,
    );
    return updated;
  }

  async reorder(
    actor: AuthenticatedUser,
    input: ReorderCategoriesRequest,
    auditCtx: HttpAuditContext,
  ): Promise<CategoryEntity[]> {
    const all = await this.repo.findAll(true);
    const byId = new Map(all.map((item) => [item.id, item]));
    const proposedParent = new Map<string, string | null>(
      all.map((item) => [item.id, item.parentId]),
    );
    const proposedPosition = new Map<string, number>(all.map((item) => [item.id, item.position]));

    for (const item of input.items) {
      if (!byId.has(item.id)) {
        throw new AppError('not_found', `Category ${item.id} not found`);
      }
      if (item.parent_id !== null && !byId.has(item.parent_id)) {
        throw new AppError('not_found', `Parent category ${item.parent_id} not found`);
      }
      if (item.parent_id === item.id) {
        throw new AppError('business_rule_violated', 'Category cannot be its own parent');
      }
      proposedParent.set(item.id, item.parent_id);
      proposedPosition.set(item.id, item.position);
    }

    // Validate acyclicity, max depth <= 3, and (parent_id, slug) uniqueness across whole tree
    const computedDepth = new Map<string, number>();
    const slugKeys = new Set<string>();

    for (const cat of all) {
      const visited = new Set<string>();
      let curr: string | null = cat.id;
      let depth = 0;
      while (curr !== null) {
        if (visited.has(curr)) {
          throw new AppError('business_rule_violated', 'Category hierarchy contains a cycle');
        }
        visited.add(curr);
        depth += 1;
        if (depth > CATEGORY_MAX_DEPTH) {
          throw new AppError(
            'business_rule_violated',
            `Category tree depth cannot exceed ${CATEGORY_MAX_DEPTH}`,
          );
        }
        curr = proposedParent.get(curr) ?? null;
      }
      computedDepth.set(cat.id, depth);

      const pKey = `${proposedParent.get(cat.id) ?? 'root'}::${cat.slug}`;
      if (slugKeys.has(pKey)) {
        throw new AppError(
          'duplicate_resource',
          `Duplicate category slug "${cat.slug}" under the same parent`,
        );
      }
      slugKeys.add(pKey);
    }

    const updates = all
      .filter((cat) => {
        const nextParent = proposedParent.get(cat.id) ?? null;
        const nextPos = proposedPosition.get(cat.id) ?? cat.position;
        const nextDepth = computedDepth.get(cat.id) ?? cat.depth;
        return nextParent !== cat.parentId || nextPos !== cat.position || nextDepth !== cat.depth;
      })
      .map((cat) => ({
        id: cat.id,
        parentId: proposedParent.get(cat.id) ?? null,
        depth: computedDepth.get(cat.id) ?? cat.depth,
        position: proposedPosition.get(cat.id) ?? cat.position,
      }));

    await this.repo.bulkUpdateHierarchy(updates);
    this.emitAudit(
      actor,
      'category.reordered',
      null,
      { after: { count: updates.length } },
      auditCtx,
    );
    return this.repo.findAll(true);
  }

  async remove(
    actor: AuthenticatedUser,
    id: string,
    auditCtx: HttpAuditContext,
  ): Promise<{ deleted: true }> {
    const existing = await this.getById(id);
    const children = await this.repo.findChildren(id);
    if (children.length > 0) {
      throw new AppError(
        'business_rule_violated',
        'Cannot delete a category while it still has child categories',
      );
    }
    await this.repo.softDelete(id, new Date());
    this.emitAudit(actor, 'category.deleted', id, { before: { ...existing } }, auditCtx);
    return { deleted: true };
  }

  private collectDescendants(rootId: string, all: CategoryEntity[]): CategoryEntity[] {
    const byParent = new Map<string, CategoryEntity[]>();
    for (const item of all) {
      if (item.parentId) {
        const list = byParent.get(item.parentId) ?? [];
        list.push(item);
        byParent.set(item.parentId, list);
      }
    }
    const result: CategoryEntity[] = [];
    const queue: string[] = [rootId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const kids = byParent.get(current) ?? [];
      for (const kid of kids) {
        result.push(kid);
        queue.push(kid.id);
      }
    }
    return result;
  }

  private emitAudit(
    actor: AuthenticatedUser,
    action: string,
    entityId: string | null,
    changes: { before?: Record<string, unknown>; after?: Record<string, unknown> },
    auditCtx: HttpAuditContext,
  ): void {
    const event: AuditRecordEvent = {
      actorType: 'user',
      actorId: actor.id,
      action,
      entityType: 'category',
      entityId,
      changes,
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    };
    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, event);
  }
}
