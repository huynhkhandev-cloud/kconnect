import { Inject, Injectable } from '@nestjs/common';
import type { CreateSavedViewRequest, UpdateSavedViewRequest } from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import type { SavedViewEntity } from '../domain/saved-view.entity';
import { SAVED_VIEW_REPOSITORY, type SavedViewRepository } from '../domain/saved-view.repository';

@Injectable()
export class SavedViewsService {
  constructor(
    @Inject(SAVED_VIEW_REPOSITORY)
    private readonly repo: SavedViewRepository,
  ) {}

  async list(actor: AuthenticatedUser): Promise<SavedViewEntity[]> {
    const teamIds = actor.teamMemberships.map((m) => m.teamId);
    const includeAll = actor.role === 'admin' || actor.role === 'manager';
    return this.repo.findVisibleForUser(actor.id, teamIds, includeAll);
  }

  async create(actor: AuthenticatedUser, input: CreateSavedViewRequest): Promise<SavedViewEntity> {
    this.assertWriteScope(actor, input.scope, input.team_id ?? null);
    return this.repo.create({
      name: input.name,
      scope: input.scope,
      ownerId: input.scope === 'personal' ? actor.id : null,
      teamId: input.scope === 'team' ? (input.team_id ?? null) : null,
      filters: input.filters,
      position: input.position,
    });
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    patch: UpdateSavedViewRequest,
  ): Promise<SavedViewEntity> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new AppError('not_found', 'Saved view not found');
    }
    this.assertCanModify(actor, existing);
    const updated = await this.repo.update(id, {
      name: patch.name,
      filters: patch.filters,
      position: patch.position,
    });
    if (!updated) {
      throw new AppError('not_found', 'Saved view not found');
    }
    return updated;
  }

  async remove(actor: AuthenticatedUser, id: string): Promise<{ deleted: true }> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new AppError('not_found', 'Saved view not found');
    }
    this.assertCanModify(actor, existing);
    await this.repo.delete(id);
    return { deleted: true };
  }

  private assertWriteScope(
    actor: AuthenticatedUser,
    scope: 'personal' | 'team' | 'global',
    teamId: string | null,
  ): void {
    if (scope === 'personal') return;
    if (scope === 'global') {
      if (actor.role !== 'admin') {
        throw new AppError('forbidden', 'Only admins can manage global saved views');
      }
      return;
    }
    if (actor.role === 'admin' || actor.role === 'manager') return;
    const isLead = actor.teamMemberships.some((m) => m.teamId === teamId && m.role === 'lead');
    if (!isLead) {
      throw new AppError('forbidden', 'Only team leads, managers, or admins can manage team views');
    }
  }

  private assertCanModify(actor: AuthenticatedUser, view: SavedViewEntity): void {
    if (view.scope === 'personal') {
      if (view.ownerId !== actor.id && actor.role !== 'admin') {
        throw new AppError('not_found', 'Saved view not found');
      }
      return;
    }
    this.assertWriteScope(actor, view.scope, view.teamId);
  }
}
