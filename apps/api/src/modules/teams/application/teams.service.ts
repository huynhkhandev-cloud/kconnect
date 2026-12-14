import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  AddTeamMemberRequest,
  CreateTeamRequest,
  ListTeamsQuery,
  ReplaceTeamMembersRequest,
  UpdateTeamRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  assertResourceAccess,
  canManageTeamMembers,
  canReadReports,
  canReadTeam,
} from '../../../common/auth/resource-policy.util';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import { UsersService, type RequestAuditContext } from '../../users';
import type { TeamEntity, TeamMemberEntity, TeamStatsSummary } from '../domain/team.entity';
import { TEAM_REPOSITORY, type TeamRepository } from '../domain/team.repository';
import {
  TEAM_OPEN_TICKETS_CHECKER,
  type TeamOpenTicketsChecker,
} from '../domain/team-open-tickets.port';

@Injectable()
export class TeamsService {
  constructor(
    @Inject(TEAM_REPOSITORY)
    private readonly teams: TeamRepository,
    private readonly usersService: UsersService,
    private readonly eventEmitter: EventEmitter2,
    @Optional()
    @Inject(TEAM_OPEN_TICKETS_CHECKER)
    private readonly openTicketsChecker?: TeamOpenTicketsChecker,
  ) {}

  async listTeams(actor: AuthenticatedUser, query: ListTeamsQuery): Promise<TeamEntity[]> {
    const canSeeAll = actor.role === 'admin' || actor.role === 'manager';
    if (query.scope === 'all' && !canSeeAll) {
      throw new AppError('forbidden', 'Insufficient permissions to list all teams');
    }

    if (query.scope === 'mine' || !canSeeAll) {
      const ownIds = actor.teamMemberships.map((m) => m.teamId);
      return this.teams.findAll(ownIds);
    }

    return this.teams.findAll();
  }

  async getTeamById(actor: AuthenticatedUser, id: string): Promise<TeamEntity> {
    const team = await this.teams.findById(id);
    if (!team) {
      throw new AppError('team_not_found', 'Team not found');
    }
    assertResourceAccess(canReadTeam(actor, team.id), 'team_not_found', 'Team not found');
    return team;
  }

  async createTeam(
    actor: AuthenticatedUser,
    input: CreateTeamRequest,
    ctx: RequestAuditContext = {},
  ): Promise<TeamEntity> {
    if (input.fallback_team_id) {
      const fallback = await this.teams.findById(input.fallback_team_id);
      if (!fallback) {
        throw new AppError('team_not_found', 'Fallback team not found');
      }
    }

    const created = await this.teams.create({
      name: input.name,
      description: input.description,
      assignmentStrategy: input.assignment_strategy,
      isStickyAssignment: input.is_sticky_assignment,
      noAgentBehavior: input.no_agent_behavior,
      fallbackTeamId: input.fallback_team_id,
      fallbackAfterMinutes: input.fallback_after_minutes,
      allowAfterHoursAssignment: input.allow_after_hours_assignment,
      agentUnavailablePolicy: input.agent_unavailable_policy,
      queueNotifyAfterMinutes: input.queue_notify_after_minutes,
      businessHoursId: input.business_hours_id,
    });

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'team.created',
      entityType: 'team',
      entityId: created.id,
      changes: {
        before: null,
        after: { name: created.name, assignment_strategy: created.assignmentStrategy },
      },
      ...ctx,
    });

    return created;
  }

  async updateTeam(
    actor: AuthenticatedUser,
    id: string,
    input: UpdateTeamRequest,
    ctx: RequestAuditContext = {},
  ): Promise<TeamEntity> {
    const existing = await this.teams.findById(id);
    if (!existing) {
      throw new AppError('team_not_found', 'Team not found');
    }

    if (input.fallback_team_id) {
      if (input.fallback_team_id === id) {
        throw new AppError('business_rule_violated', 'A team cannot use itself as a fallback team');
      }
      const fallback = await this.teams.findById(input.fallback_team_id);
      if (!fallback) {
        throw new AppError('team_not_found', 'Fallback team not found');
      }
    }

    const updated = await this.teams.update(id, {
      name: input.name,
      description: input.description,
      assignmentStrategy: input.assignment_strategy,
      isStickyAssignment: input.is_sticky_assignment,
      noAgentBehavior: input.no_agent_behavior,
      fallbackTeamId: input.fallback_team_id,
      fallbackAfterMinutes: input.fallback_after_minutes,
      allowAfterHoursAssignment: input.allow_after_hours_assignment,
      agentUnavailablePolicy: input.agent_unavailable_policy,
      queueNotifyAfterMinutes: input.queue_notify_after_minutes,
      businessHoursId: input.business_hours_id,
    });

    if (!updated) {
      throw new AppError('team_not_found', 'Team not found');
    }

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'team.updated',
      entityType: 'team',
      entityId: updated.id,
      changes: {
        before: { name: existing.name, assignment_strategy: existing.assignmentStrategy },
        after: { name: updated.name, assignment_strategy: updated.assignmentStrategy },
      },
      ...ctx,
    });

    return updated;
  }

  async deleteTeam(
    actor: AuthenticatedUser,
    id: string,
    reassignToTeamId?: string,
    ctx: RequestAuditContext = {},
  ): Promise<{ deleted: true }> {
    const existing = await this.teams.findById(id);
    if (!existing) {
      throw new AppError('team_not_found', 'Team not found');
    }

    if (this.openTicketsChecker) {
      const openCount = await this.openTicketsChecker.countOpenTicketsForTeam(id);
      if (openCount > 0) {
        if (!reassignToTeamId) {
          throw new AppError(
            'has_open_tickets',
            `Team still has ${openCount} open ticket(s); provide reassign_to_team_id to reassign before deleting`,
          );
        }
        if (reassignToTeamId === id) {
          throw new AppError(
            'business_rule_violated',
            'Cannot reassign open tickets to the team being deleted',
          );
        }
        const target = await this.teams.findById(reassignToTeamId);
        if (!target) {
          throw new AppError('team_not_found', 'Target reassignment team not found');
        }
        await this.openTicketsChecker.reassignOpenTickets(id, target.id);
      }
    }

    await this.teams.softDelete(id, new Date());

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'team.deleted',
      entityType: 'team',
      entityId: id,
      changes: {
        before: { name: existing.name, is_active: existing.isActive },
        after: { is_active: false, reassign_to_team_id: reassignToTeamId ?? null },
      },
      ...ctx,
    });

    return { deleted: true };
  }

  async listMembers(actor: AuthenticatedUser, teamId: string): Promise<TeamMemberEntity[]> {
    await this.getTeamById(actor, teamId);
    return this.teams.listMembers(teamId);
  }

  async replaceMembers(
    actor: AuthenticatedUser,
    teamId: string,
    input: ReplaceTeamMembersRequest,
    ctx: RequestAuditContext = {},
  ): Promise<TeamMemberEntity[]> {
    const team = await this.teams.findById(teamId);
    if (!team) {
      throw new AppError('team_not_found', 'Team not found');
    }

    if (!canManageTeamMembers(actor, teamId)) {
      throw new AppError('forbidden', 'Only admins or leads of this team can replace members');
    }

    const seen = new Set<string>();
    for (const member of input.members) {
      if (seen.has(member.user_id)) {
        throw new AppError('duplicate_resource', 'Duplicate user_id in team members payload');
      }
      seen.add(member.user_id);
    }

    if (input.members.length > 0) {
      const foundUsers = await this.usersService.findByIds(Array.from(seen));
      if (foundUsers.length !== seen.size) {
        throw new AppError('user_not_found', 'One or more specified users do not exist');
      }
    }

    const updated = await this.teams.replaceMembers(
      teamId,
      input.members.map((m) => ({ userId: m.user_id, role: m.role })),
    );

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'team.members_replaced',
      entityType: 'team',
      entityId: teamId,
      changes: {
        before: null,
        after: { member_count: updated.length },
      },
      ...ctx,
    });

    return updated;
  }

  async addMember(
    actor: AuthenticatedUser,
    teamId: string,
    input: AddTeamMemberRequest,
    ctx: RequestAuditContext = {},
  ): Promise<TeamMemberEntity> {
    const team = await this.teams.findById(teamId);
    if (!team) {
      throw new AppError('team_not_found', 'Team not found');
    }

    const user = await this.usersService.findById(input.user_id);
    if (!user) {
      throw new AppError('user_not_found', 'User not found');
    }

    const member = await this.teams.addMember(teamId, input.user_id, input.role);

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'team.member_added',
      entityType: 'team',
      entityId: teamId,
      changes: {
        before: null,
        after: { user_id: input.user_id, role: input.role },
      },
      ...ctx,
    });

    return member;
  }

  async removeMember(
    actor: AuthenticatedUser,
    teamId: string,
    userId: string,
    ctx: RequestAuditContext = {},
  ): Promise<{ removed: true }> {
    const team = await this.teams.findById(teamId);
    if (!team) {
      throw new AppError('team_not_found', 'Team not found');
    }

    const removed = await this.teams.removeMember(teamId, userId);
    if (!removed) {
      throw new AppError('not_found', 'Team membership not found');
    }

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'team.member_removed',
      entityType: 'team',
      entityId: teamId,
      changes: {
        before: { user_id: userId },
        after: null,
      },
      ...ctx,
    });

    return { removed: true };
  }

  async getTeamStats(actor: AuthenticatedUser, teamId: string): Promise<TeamStatsSummary> {
    const team = await this.teams.findById(teamId);
    if (!team) {
      throw new AppError('team_not_found', 'Team not found');
    }
    if (!canReadReports(actor, teamId)) {
      throw new AppError('forbidden', 'Insufficient permissions to view team statistics');
    }

    const members = await this.teams.listMembers(teamId);
    const users = await this.usersService.findByIds(members.map((m) => m.userId));
    const activeUsers = users.filter((u) => u.status === 'active');

    let onlineAgentCount = 0;
    let busyAgentCount = 0;
    let offlineAgentCount = 0;
    let totalOpenTickets = 0;
    let totalCapacity = 0;

    for (const u of activeUsers) {
      if (u.availability === 'online') onlineAgentCount += 1;
      else if (u.availability === 'busy') busyAgentCount += 1;
      else offlineAgentCount += 1;

      totalOpenTickets += u.openTicketCount;
      totalCapacity += u.maxConcurrentTickets;
    }

    return {
      teamId: team.id,
      memberCount: members.length,
      onlineAgentCount,
      busyAgentCount,
      offlineAgentCount,
      totalOpenTickets,
      totalCapacity,
    };
  }

  private async emitAudit(event: AuditRecordEvent): Promise<void> {
    await this.eventEmitter.emitAsync(DOMAIN_EVENTS.AUDIT_RECORD, event);
  }
}
