import type {
  AgentUnavailablePolicy,
  AssignmentStrategyKey,
  NoAgentBehavior,
  TeamMemberRole,
} from '@kconnect/shared';

export interface RoundRobinCursor {
  lastUserId: string | null;
  updatedAt: Date;
}

export interface TeamEntity {
  id: string;
  name: string;
  description: string;
  assignmentStrategy: AssignmentStrategyKey;
  isStickyAssignment: boolean;
  noAgentBehavior: NoAgentBehavior;
  fallbackTeamId: string | null;
  fallbackAfterMinutes: number;
  allowAfterHoursAssignment: boolean;
  agentUnavailablePolicy: AgentUnavailablePolicy;
  queueNotifyAfterMinutes: number;
  businessHoursId: string | null;
  roundRobinCursor: RoundRobinCursor;
  isActive: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface TeamMemberEntity {
  id: string;
  teamId: string;
  userId: string;
  role: TeamMemberRole;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CreateTeamRecordInput {
  name: string;
  description: string;
  assignmentStrategy: AssignmentStrategyKey;
  isStickyAssignment: boolean;
  noAgentBehavior: NoAgentBehavior;
  fallbackTeamId: string | null;
  fallbackAfterMinutes: number;
  allowAfterHoursAssignment: boolean;
  agentUnavailablePolicy: AgentUnavailablePolicy;
  queueNotifyAfterMinutes: number;
  businessHoursId: string | null;
}

export interface UpdateTeamRecordInput {
  name?: string;
  description?: string;
  assignmentStrategy?: AssignmentStrategyKey;
  isStickyAssignment?: boolean;
  noAgentBehavior?: NoAgentBehavior;
  fallbackTeamId?: string | null;
  fallbackAfterMinutes?: number;
  allowAfterHoursAssignment?: boolean;
  agentUnavailablePolicy?: AgentUnavailablePolicy;
  queueNotifyAfterMinutes?: number;
  businessHoursId?: string | null;
}

export interface TeamStatsSummary {
  teamId: string;
  memberCount: number;
  onlineAgentCount: number;
  busyAgentCount: number;
  offlineAgentCount: number;
  totalOpenTickets: number;
  totalCapacity: number;
}
