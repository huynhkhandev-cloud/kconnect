import type { TeamMemberResponse, TeamResponse, TeamStatsResponse } from '@kconnect/shared';
import type { TeamEntity, TeamMemberEntity, TeamStatsSummary } from '../domain/team.entity';

export function presentTeam(team: TeamEntity): TeamResponse {
  return {
    id: team.id,
    name: team.name,
    description: team.description,
    assignment_strategy: team.assignmentStrategy,
    is_sticky_assignment: team.isStickyAssignment,
    no_agent_behavior: team.noAgentBehavior,
    fallback_team_id: team.fallbackTeamId,
    fallback_after_minutes: team.fallbackAfterMinutes,
    allow_after_hours_assignment: team.allowAfterHoursAssignment,
    agent_unavailable_policy: team.agentUnavailablePolicy,
    queue_notify_after_minutes: team.queueNotifyAfterMinutes,
    business_hours_id: team.businessHoursId,
    is_active: team.isActive,
    created_at: team.createdAt.toISOString(),
    updated_at: team.updatedAt.toISOString(),
  };
}

export function presentTeamMember(member: TeamMemberEntity): TeamMemberResponse {
  return {
    id: member.id,
    team_id: member.teamId,
    user_id: member.userId,
    role: member.role,
    created_at: member.createdAt.toISOString(),
  };
}

export function presentTeamStats(stats: TeamStatsSummary): TeamStatsResponse {
  return {
    team_id: stats.teamId,
    member_count: stats.memberCount,
    online_agent_count: stats.onlineAgentCount,
    busy_agent_count: stats.busyAgentCount,
    offline_agent_count: stats.offlineAgentCount,
    total_open_tickets: stats.totalOpenTickets,
    total_capacity: stats.totalCapacity,
  };
}
