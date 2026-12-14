export { TeamsModule } from './teams.module';
export { TeamsService } from './application/teams.service';
export { TEAM_REPOSITORY, type TeamRepository } from './domain/team.repository';
export {
  TEAM_OPEN_TICKETS_CHECKER,
  type TeamOpenTicketsChecker,
} from './domain/team-open-tickets.port';
export type {
  CreateTeamRecordInput,
  TeamEntity,
  TeamMemberEntity,
  TeamStatsSummary,
  UpdateTeamRecordInput,
} from './domain/team.entity';
