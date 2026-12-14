import type { UserTeamMembership } from './auth-user.types';

export const TEAM_MEMBERSHIP_LOOKUP = Symbol('TEAM_MEMBERSHIP_LOOKUP');

export interface TeamMembershipLookupPort {
  findMembershipsByUserId(userId: string): Promise<UserTeamMembership[]>;
  findUserIdsByTeamId(teamId: string): Promise<string[]>;
  assignUserToTeams(userId: string, teamIds: string[]): Promise<void>;
}
