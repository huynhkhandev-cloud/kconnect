import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateCannedResponseRequest,
  ListCannedResponsesQuery,
  UpdateCannedResponseRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import { buildCannedOwnerKey, type CannedResponseEntity } from '../domain/canned-response.entity';
import {
  CANNED_RESPONSE_REPOSITORY,
  type CannedResponseRepository,
} from '../domain/canned-response.repository';

@Injectable()
export class CannedResponsesService {
  constructor(
    @Inject(CANNED_RESPONSE_REPOSITORY)
    private readonly repo: CannedResponseRepository,
  ) {}

  async list(
    actor: AuthenticatedUser,
    query: ListCannedResponsesQuery,
  ): Promise<CannedResponseEntity[]> {
    const allowedTeamIds =
      actor.role === 'admin' || actor.role === 'manager'
        ? 'all'
        : actor.teamMemberships.map((m) => m.teamId);

    return this.repo.listVisible({
      scope: query.scope,
      teamId: query.team_id,
      q: query.q,
      includeInactive: query.include_inactive ?? false,
      allowedTeamIds,
      ownerUserId: actor.id,
    });
  }

  async getById(actor: AuthenticatedUser, id: string): Promise<CannedResponseEntity> {
    const item = await this.repo.findById(id);
    if (!item || !this.canRead(actor, item)) {
      throw new AppError('not_found', 'Canned response not found');
    }
    return item;
  }

  async create(
    actor: AuthenticatedUser,
    input: CreateCannedResponseRequest,
  ): Promise<CannedResponseEntity> {
    this.assertCanManageScope(actor, input.scope, input.team_id ?? null, actor.id);

    const teamId = input.scope === 'team' ? (input.team_id ?? null) : null;
    const ownerId = input.scope === 'personal' ? actor.id : null;
    const ownerKey = buildCannedOwnerKey(input.scope, teamId, ownerId);

    return this.repo.create({
      shortcut: input.shortcut,
      title: input.title,
      content: input.content,
      scope: input.scope,
      teamId,
      ownerId,
      ownerKey,
      isActive: input.is_active,
    });
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    input: UpdateCannedResponseRequest,
  ): Promise<CannedResponseEntity> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new AppError('not_found', 'Canned response not found');
    }
    this.assertCanManageScope(actor, existing.scope, existing.teamId, existing.ownerId);

    const updated = await this.repo.update(id, {
      shortcut: input.shortcut,
      title: input.title,
      content: input.content,
      isActive: input.is_active,
    });
    if (!updated) {
      throw new AppError('not_found', 'Canned response not found');
    }
    return updated;
  }

  async remove(actor: AuthenticatedUser, id: string): Promise<{ deleted: true }> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new AppError('not_found', 'Canned response not found');
    }
    this.assertCanManageScope(actor, existing.scope, existing.teamId, existing.ownerId);
    await this.repo.delete(id);
    return { deleted: true };
  }

  private canRead(actor: AuthenticatedUser, item: CannedResponseEntity): boolean {
    if (item.scope === 'global') return true;
    if (item.scope === 'personal') return item.ownerId === actor.id;
    if (actor.role === 'admin' || actor.role === 'manager') return true;
    return item.teamId !== null && actor.teamMemberships.some((m) => m.teamId === item.teamId);
  }

  private assertCanManageScope(
    actor: AuthenticatedUser,
    scope: 'global' | 'team' | 'personal',
    teamId: string | null,
    ownerId: string | null,
  ): void {
    if (scope === 'global') {
      if (actor.role !== 'admin') {
        throw new AppError('forbidden', 'Only admins can manage global canned responses');
      }
      return;
    }

    if (scope === 'team') {
      if (actor.role === 'admin' || actor.role === 'manager') {
        return;
      }
      const isLeadOfTeam =
        teamId !== null &&
        actor.teamMemberships.some((m) => m.teamId === teamId && m.role === 'lead');
      if (!isLeadOfTeam) {
        throw new AppError(
          'forbidden',
          'Only team leads, managers, or admins can manage team canned responses',
        );
      }
      return;
    }

    // personal
    if (ownerId !== actor.id) {
      throw new AppError('forbidden', 'You can only manage your own personal canned responses');
    }
  }
}
