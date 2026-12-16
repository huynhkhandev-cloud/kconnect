import { WORKSPACE_AGENTS } from '../../common/tenancy/workspace-agent.port';
import { WorkspaceJobRunner } from '../../common/jobs/workspace-job-runner.service';
import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TENANT_LOOKUP_PORT } from '../../common/tenancy/tenant-lookup.port';
import { AuthModule } from '../auth';
import { ChannelsModule } from '../channels';
import { SettingsModule } from '../settings';
import { TeamsModule } from '../teams';
import { UsersModule } from '../users';
import { SignupService } from './application/signup.service';
import { WorkspacesService } from './application/workspaces.service';
import { WORKSPACE_REPOSITORY } from './domain/workspace.repository';
import { WorkspaceDocument, WorkspaceSchema } from './infrastructure/schemas/workspace.schema';
import {
  WorkspaceInvitationDocument,
  WorkspaceInvitationSchema,
} from './infrastructure/schemas/workspace-invitation.schema';
import {
  WorkspaceMemberDocument,
  WorkspaceMemberSchema,
} from './infrastructure/schemas/workspace-member.schema';
import { WorkspaceMongoRepository } from './infrastructure/workspace.mongo-repository';
import { SignupController } from './presentation/signup.controller';
import { WorkspacesController } from './presentation/workspaces.controller';

@Global()
@Module({
  imports: [
    UsersModule,
    AuthModule,
    TeamsModule,
    ChannelsModule,
    SettingsModule,
    MongooseModule.forFeature([
      { name: WorkspaceDocument.name, schema: WorkspaceSchema },
      { name: WorkspaceMemberDocument.name, schema: WorkspaceMemberSchema },
      { name: WorkspaceInvitationDocument.name, schema: WorkspaceInvitationSchema },
    ]),
  ],
  controllers: [WorkspacesController, SignupController],
  providers: [
    WorkspaceJobRunner,
    WorkspaceMongoRepository,
    { provide: WORKSPACE_AGENTS, useExisting: WorkspaceMongoRepository },
    {
      provide: WORKSPACE_REPOSITORY,
      useExisting: WorkspaceMongoRepository,
    },
    WorkspacesService,
    SignupService,
    {
      provide: TENANT_LOOKUP_PORT,
      useExisting: WorkspacesService,
    },
  ],
  exports: [
    WORKSPACE_AGENTS,
    WorkspaceJobRunner,
    WORKSPACE_REPOSITORY,
    WorkspacesService,
    SignupService,
    TENANT_LOOKUP_PORT,
  ],
})
export class WorkspacesModule {}
