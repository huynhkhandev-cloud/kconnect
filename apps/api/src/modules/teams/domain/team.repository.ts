import type { TeamMemberRole } from '@kconnect/shared';
import type {
  CreateTeamRecordInput,
  TeamEntity,
  TeamMemberEntity,
  UpdateTeamRecordInput,
} from './team.entity';

export const TEAM_REPOSITORY = Symbol('TEAM_REPOSITORY');

export interface TeamRepository {
  create(input: CreateTeamRecordInput): Promise<TeamEntity>;
  findById(id: string): Promise<TeamEntity | null>;
  findAll(teamIds?: string[]): Promise<TeamEntity[]>;
  update(id: string, patch: UpdateTeamRecordInput): Promise<TeamEntity | null>;
  softDelete(id: string, now: Date): Promise<boolean>;
  listMembers(teamId: string): Promise<TeamMemberEntity[]>;
  replaceMembers(
    teamId: string,
    members: Array<{ userId: string; role: TeamMemberRole }>,
  ): Promise<TeamMemberEntity[]>;
  addMember(teamId: string, userId: string, role: TeamMemberRole): Promise<TeamMemberEntity>;
  removeMember(teamId: string, userId: string): Promise<boolean>;
  advanceRoundRobinCursor(
    teamId: string,
    previousLastUserId: string | null,
    nextLastUserId: string,
    now: Date,
  ): Promise<boolean>;
  findTeamsByUserId(userId: string): Promise<TeamEntity[]>;
}
