import type { UserAvailability, WorkspaceRole } from '@kconnect/shared';

export const WORKSPACE_AGENTS = Symbol('WORKSPACE_AGENTS');

export interface AgentMembership {
  userId: string;
  role: WorkspaceRole;
  availability: UserAvailability;
  openTicketCount: number;
  maxConcurrentTickets: number;
  skills: string[];
  languages: string[];
  lastAssignedAt: Date | null;
}

export interface WorkspaceAgentStore {
  listAgents(
    workspaceId: string,
    ids?: string[],
    availableOnly?: boolean,
  ): Promise<AgentMembership[]>;
  reserveAgent(
    workspaceId: string,
    ids: string[],
    now: Date,
    ignoreCapacity: boolean,
  ): Promise<AgentMembership | null>;
  updateAgentLoad(
    workspaceId: string,
    id: string,
    patch: { count: number } | { delta: number; assignedAt?: Date },
  ): Promise<void>;
  setAgentAvailability(
    workspaceId: string,
    id: string,
    availability: UserAvailability,
  ): Promise<AgentMembership | null>;
}
