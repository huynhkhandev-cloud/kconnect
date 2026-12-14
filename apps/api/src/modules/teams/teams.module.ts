import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TEAM_MEMBERSHIP_LOOKUP } from '../../common/auth/team-membership-lookup.port';
import { UsersModule } from '../users';
import { TeamsService } from './application/teams.service';
import { TEAM_REPOSITORY } from './domain/team.repository';
import {
  TEAM_OPEN_TICKETS_CHECKER,
  type TeamOpenTicketsChecker,
} from './domain/team-open-tickets.port';
import { TeamDocument, TeamSchema } from './infrastructure/schemas/team.schema';
import { TeamMemberDocument, TeamMemberSchema } from './infrastructure/schemas/team-member.schema';
import { TeamMongoRepository } from './infrastructure/team.mongo-repository';
import { TeamsController } from './presentation/teams.controller';

function createBindableTeamOpenTicketsChecker(): TeamOpenTicketsChecker & {
  bindImplementation: (impl: TeamOpenTicketsChecker) => void;
} {
  let delegate: TeamOpenTicketsChecker = {
    countOpenTicketsForTeam: () => Promise.resolve(0),
    reassignOpenTickets: () => Promise.resolve(0),
  };
  return {
    bindImplementation(impl: TeamOpenTicketsChecker): void {
      delegate = impl;
    },
    countOpenTicketsForTeam: (teamId) => delegate.countOpenTicketsForTeam(teamId),
    reassignOpenTickets: (fromTeamId, toTeamId) =>
      delegate.reassignOpenTickets(fromTeamId, toTeamId),
  };
}

@Global()
@Module({
  imports: [
    UsersModule,
    MongooseModule.forFeature([
      { name: TeamDocument.name, schema: TeamSchema },
      { name: TeamMemberDocument.name, schema: TeamMemberSchema },
    ]),
  ],
  controllers: [TeamsController],
  providers: [
    TeamMongoRepository,
    {
      provide: TEAM_REPOSITORY,
      useExisting: TeamMongoRepository,
    },
    {
      provide: TEAM_MEMBERSHIP_LOOKUP,
      useExisting: TeamMongoRepository,
    },
    {
      provide: TEAM_OPEN_TICKETS_CHECKER,
      useFactory: createBindableTeamOpenTicketsChecker,
    },
    TeamsService,
  ],
  exports: [TEAM_REPOSITORY, TEAM_MEMBERSHIP_LOOKUP, TEAM_OPEN_TICKETS_CHECKER, TeamsService],
})
export class TeamsModule {}
