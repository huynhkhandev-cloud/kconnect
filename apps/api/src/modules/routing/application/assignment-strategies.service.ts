import { Inject, Injectable } from '@nestjs/common';
import { BUSINESS_HOURS_REPOSITORY, isOpenAt, type BusinessHoursRepository } from '../../settings';
import { TEAM_REPOSITORY, type TeamEntity, type TeamRepository } from '../../teams';
import { USER_REPOSITORY, type UserEntity, type UserRepository } from '../../users';
import {
  AssignmentStrategyRegistry,
  type AssignmentContext,
  type AssignmentStrategy,
} from '../domain/assignment-strategy.port';
import { filterAgentsBySkillAndLanguage } from '../domain/skill-matching.util';

export interface TeamAssignmentResolution {
  assigneeId: string | null;
  strategy: string;
  isSticky: boolean;
  reason: string;
  candidateAgentIds: string[];
}

@Injectable()
export class AssignmentStrategiesService {
  readonly registry = new AssignmentStrategyRegistry();

  constructor(
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    @Inject(TEAM_REPOSITORY)
    private readonly teamRepo: TeamRepository,
    @Inject(BUSINESS_HOURS_REPOSITORY)
    private readonly businessHoursRepo: BusinessHoursRepository,
  ) {
    this.registerBuiltInStrategies();
  }

  private registerBuiltInStrategies(): void {
    const manualStrategy: AssignmentStrategy = {
      key: 'manual',
      reserve: () => Promise.resolve(null),
      preview: () => Promise.resolve(null),
    };

    const leastLoadedStrategy: AssignmentStrategy = {
      key: 'least_loaded',
      reserve: async (ctx: AssignmentContext): Promise<string | null> => {
        if (ctx.eligibleUserIds.length === 0) return null;
        const reserved = await this.userRepo.reserveLeastLoadedAgent(ctx.eligibleUserIds, ctx.now);
        return reserved ? reserved.id : null;
      },
      preview: async (ctx: AssignmentContext): Promise<string | null> => {
        if (ctx.eligibleUserIds.length === 0) return null;
        const candidates = await this.userRepo.findEligibleAgents(ctx.eligibleUserIds);
        if (candidates.length === 0) return null;
        candidates.sort((a, b) => {
          if (a.openTicketCount !== b.openTicketCount) {
            return a.openTicketCount - b.openTicketCount;
          }
          const aTime = a.lastAssignedAt ? a.lastAssignedAt.getTime() : 0;
          const bTime = b.lastAssignedAt ? b.lastAssignedAt.getTime() : 0;
          if (aTime !== bTime) return aTime - bTime;
          return a.id.localeCompare(b.id);
        });
        return candidates[0]?.id ?? null;
      },
    };

    const roundRobinStrategy: AssignmentStrategy = {
      key: 'round_robin',
      reserve: async (ctx: AssignmentContext): Promise<string | null> => {
        if (ctx.eligibleUserIds.length === 0) return null;
        const ordered = this.orderRoundRobinCandidates(
          ctx.eligibleUserIds,
          ctx.team.roundRobinCursor.lastUserId,
        );
        const previousCursor = ctx.team.roundRobinCursor.lastUserId;

        for (const candidateId of ordered) {
          const reserved = await this.userRepo.reserveSpecificAgent(candidateId, ctx.now);
          if (reserved) {
            // Conditional cursor advance (never blocks if another worker advanced it)
            await this.teamRepo.advanceRoundRobinCursor(
              ctx.team.id,
              previousCursor,
              reserved.id,
              ctx.now,
            );
            return reserved.id;
          }
        }
        return null;
      },
      preview: (ctx: AssignmentContext): Promise<string | null> => {
        if (ctx.eligibleUserIds.length === 0) return Promise.resolve(null);
        const ordered = this.orderRoundRobinCandidates(
          ctx.eligibleUserIds,
          ctx.team.roundRobinCursor.lastUserId,
        );
        return Promise.resolve(ordered[0] ?? null);
      },
    };

    const skillBasedStrategy: AssignmentStrategy = {
      key: 'skill_based',
      reserve: async (ctx: AssignmentContext): Promise<string | null> => {
        if (ctx.eligibleUserIds.length === 0) return null;
        const candidates = await this.userRepo.findEligibleAgents(ctx.eligibleUserIds);
        const matched = filterAgentsBySkillAndLanguage(
          candidates,
          ctx.requiredSkills ?? [],
          ctx.requiredLanguage ?? null,
        );
        if (matched.length === 0) return null;
        const reserved = await this.userRepo.reserveLeastLoadedAgent(
          matched.map((a) => a.id),
          ctx.now,
        );
        return reserved ? reserved.id : null;
      },
      preview: async (ctx: AssignmentContext): Promise<string | null> => {
        if (ctx.eligibleUserIds.length === 0) return null;
        const candidates = await this.userRepo.findEligibleAgents(ctx.eligibleUserIds);
        const matched = filterAgentsBySkillAndLanguage(
          candidates,
          ctx.requiredSkills ?? [],
          ctx.requiredLanguage ?? null,
        );
        if (matched.length === 0) return null;
        matched.sort((a, b) => {
          if (a.openTicketCount !== b.openTicketCount) {
            return a.openTicketCount - b.openTicketCount;
          }
          const aTime = a.lastAssignedAt ? a.lastAssignedAt.getTime() : 0;
          const bTime = b.lastAssignedAt ? b.lastAssignedAt.getTime() : 0;
          if (aTime !== bTime) return aTime - bTime;
          return a.id.localeCompare(b.id);
        });
        return matched[0]?.id ?? null;
      },
    };

    this.registry.register(manualStrategy);
    this.registry.register(leastLoadedStrategy);
    this.registry.register(roundRobinStrategy);
    this.registry.register(skillBasedStrategy);
  }

  orderRoundRobinCandidates(eligibleIds: string[], lastUserId: string | null): string[] {
    const sorted = [...eligibleIds].sort((a, b) => a.localeCompare(b));
    if (sorted.length === 0 || !lastUserId) {
      return sorted;
    }
    const nextIdx = sorted.findIndex((id) => id.localeCompare(lastUserId) > 0);
    if (nextIdx <= 0) {
      return sorted;
    }
    return [...sorted.slice(nextIdx), ...sorted.slice(0, nextIdx)];
  }

  async isTeamWithinAssignmentHours(team: TeamEntity, now: Date): Promise<boolean> {
    if (team.allowAfterHoursAssignment || !team.businessHoursId) {
      return true;
    }
    const schedule = await this.businessHoursRepo.findById(team.businessHoursId);
    if (!schedule) {
      return true;
    }
    return isOpenAt(now, {
      timeZone: schedule.timeZone,
      weeklySchedule: schedule.weeklySchedule,
      holidays: schedule.holidays,
    });
  }

  async getEligibleAgentsForTeam(
    team: TeamEntity,
    excludeUserIds: string[],
    now: Date,
  ): Promise<{ openForAssignment: boolean; agents: UserEntity[] }> {
    const openForAssignment = await this.isTeamWithinAssignmentHours(team, now);
    if (!openForAssignment) {
      return { openForAssignment: false, agents: [] };
    }

    const members = await this.teamRepo.listMembers(team.id);
    const excludeSet = new Set(excludeUserIds);
    const memberIds = members.map((m) => m.userId).filter((id) => !excludeSet.has(id));
    if (memberIds.length === 0) {
      return { openForAssignment: true, agents: [] };
    }

    const eligible = await this.userRepo.findEligibleAgents(memberIds);
    return { openForAssignment: true, agents: eligible };
  }

  async reserveAgentForTeam(input: {
    ticketId: string;
    team: TeamEntity;
    preferredAssigneeId?: string | null;
    lastAgentId?: string | null;
    excludeUserIds?: string[];
    requiredSkills?: string[];
    requiredLanguage?: string | null;
    now?: Date;
  }): Promise<TeamAssignmentResolution> {
    const now = input.now ?? new Date();
    const excludeUserIds = input.excludeUserIds ?? [];
    const { openForAssignment, agents } = await this.getEligibleAgentsForTeam(
      input.team,
      excludeUserIds,
      now,
    );
    const candidateAgentIds = agents.map((a) => a.id);

    if (!openForAssignment) {
      return {
        assigneeId: null,
        strategy: input.team.assignmentStrategy,
        isSticky: false,
        reason: 'team_outside_business_hours',
        candidateAgentIds: [],
      };
    }

    // Explicit preferred assignee from routing rule target (if eligible & member)
    if (input.preferredAssigneeId && candidateAgentIds.includes(input.preferredAssigneeId)) {
      const reserved = await this.userRepo.reserveSpecificAgent(input.preferredAssigneeId, now);
      if (reserved) {
        return {
          assigneeId: reserved.id,
          strategy: 'rule_target',
          isSticky: false,
          reason: 'routing_rule_assignee',
          candidateAgentIds,
        };
      }
    }

    // Manual team strategy does not auto-assign
    if (input.team.assignmentStrategy === 'manual') {
      return {
        assigneeId: null,
        strategy: 'manual',
        isSticky: false,
        reason: 'manual_strategy',
        candidateAgentIds,
      };
    }

    // Sticky assignment (docs/08 §3.3): try contact.last_agent_id first if eligible
    if (
      input.team.isStickyAssignment &&
      input.lastAgentId &&
      candidateAgentIds.includes(input.lastAgentId)
    ) {
      const stickyReserved = await this.userRepo.reserveSpecificAgent(input.lastAgentId, now);
      if (stickyReserved) {
        return {
          assigneeId: stickyReserved.id,
          strategy: input.team.assignmentStrategy,
          isSticky: true,
          reason: 'sticky_assignment',
          candidateAgentIds,
        };
      }
    }

    const strategy =
      this.registry.get(input.team.assignmentStrategy) ?? this.registry.get('least_loaded')!;
    const reservedId = await strategy.reserve({
      ticketId: input.ticketId,
      team: input.team,
      eligibleUserIds: candidateAgentIds,
      excludeUserIds,
      lastAgentId: input.lastAgentId ?? null,
      requiredSkills: input.requiredSkills,
      requiredLanguage: input.requiredLanguage,
      now,
    });

    return {
      assigneeId: reservedId,
      strategy: strategy.key,
      isSticky: false,
      reason: reservedId ? `strategy:${strategy.key}` : 'no_eligible_agent',
      candidateAgentIds,
    };
  }

  async reserveAnywayForTeam(
    team: TeamEntity,
    excludeUserIds: string[],
    now = new Date(),
  ): Promise<string | null> {
    const members = await this.teamRepo.listMembers(team.id);
    const excludeSet = new Set(excludeUserIds);
    const memberIds = members.map((m) => m.userId).filter((id) => !excludeSet.has(id));
    if (memberIds.length === 0) return null;
    const reserved = await this.userRepo.reserveLeastLoadedAgent(memberIds, now, {
      ignorePresenceAndCapacity: true,
    });
    return reserved ? reserved.id : null;
  }

  /**
   * Read-only simulation (ZERO database writes) for POST /routing-rules/simulate.
   */
  async previewAgentForTeam(input: {
    team: TeamEntity;
    preferredAssigneeId?: string | null;
    lastAgentId?: string | null;
    requiredSkills?: string[];
    requiredLanguage?: string | null;
    now?: Date;
  }): Promise<TeamAssignmentResolution> {
    const now = input.now ?? new Date();
    const { openForAssignment, agents } = await this.getEligibleAgentsForTeam(input.team, [], now);
    const candidateAgentIds = agents.map((a) => a.id);

    if (!openForAssignment) {
      return {
        assigneeId: null,
        strategy: input.team.assignmentStrategy,
        isSticky: false,
        reason: 'team_outside_business_hours',
        candidateAgentIds: [],
      };
    }

    if (input.preferredAssigneeId && candidateAgentIds.includes(input.preferredAssigneeId)) {
      return {
        assigneeId: input.preferredAssigneeId,
        strategy: 'rule_target',
        isSticky: false,
        reason: 'routing_rule_assignee',
        candidateAgentIds,
      };
    }

    if (input.team.assignmentStrategy === 'manual') {
      return {
        assigneeId: null,
        strategy: 'manual',
        isSticky: false,
        reason: 'manual_strategy',
        candidateAgentIds,
      };
    }

    if (
      input.team.isStickyAssignment &&
      input.lastAgentId &&
      candidateAgentIds.includes(input.lastAgentId)
    ) {
      return {
        assigneeId: input.lastAgentId,
        strategy: input.team.assignmentStrategy,
        isSticky: true,
        reason: 'sticky_assignment',
        candidateAgentIds,
      };
    }

    const strategy =
      this.registry.get(input.team.assignmentStrategy) ?? this.registry.get('least_loaded')!;
    const picked = await strategy.preview({
      ticketId: 'simulation',
      team: input.team,
      eligibleUserIds: candidateAgentIds,
      excludeUserIds: [],
      lastAgentId: input.lastAgentId ?? null,
      requiredSkills: input.requiredSkills,
      requiredLanguage: input.requiredLanguage,
      now,
    });

    return {
      assigneeId: picked,
      strategy: strategy.key,
      isSticky: false,
      reason: picked ? `strategy:${strategy.key}` : 'no_eligible_agent',
      candidateAgentIds,
    };
  }
}
