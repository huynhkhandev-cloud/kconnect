import type { TeamEntity } from '../../teams';

export interface AssignmentContext {
  ticketId: string;
  team: TeamEntity;
  eligibleUserIds: string[];
  excludeUserIds: string[];
  lastAgentId: string | null;
  requiredSkills?: string[];
  requiredLanguage?: string | null;
  now: Date;
}

export interface AssignmentStrategy {
  readonly key: string;
  /**
   * Atomically reserve one eligible agent for the ticket and return their userId, or null if none.
   */
  reserve(ctx: AssignmentContext): Promise<string | null>;
  /**
   * Read-only simulation (no DB mutations) returning the candidate agent ID that would be picked.
   */
  preview(ctx: AssignmentContext): Promise<string | null>;
}

export class AssignmentStrategyRegistry {
  private readonly strategies = new Map<string, AssignmentStrategy>();

  register(strategy: AssignmentStrategy): void {
    this.strategies.set(strategy.key, strategy);
  }

  get(key: string): AssignmentStrategy | undefined {
    return this.strategies.get(key);
  }

  listKeys(): string[] {
    return Array.from(this.strategies.keys());
  }
}
