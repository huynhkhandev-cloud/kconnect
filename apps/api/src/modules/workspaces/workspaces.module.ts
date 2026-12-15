import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TENANT_LOOKUP_PORT } from '../../common/tenancy/tenant-lookup.port';
import { UsersModule } from '../users';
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
import { WorkspacesController } from './presentation/workspaces.controller';

@Global()
@Module({
  imports: [
    UsersModule,
    MongooseModule.forFeature([
      { name: WorkspaceDocument.name, schema: WorkspaceSchema },
      { name: WorkspaceMemberDocument.name, schema: WorkspaceMemberSchema },
      { name: WorkspaceInvitationDocument.name, schema: WorkspaceInvitationSchema },
    ]),
  ],
  controllers: [WorkspacesController],
  providers: [
    WorkspaceMongoRepository,
    {
      provide: WORKSPACE_REPOSITORY,
      useExisting: WorkspaceMongoRepository,
    },
    WorkspacesService,
    {
      provide: TENANT_LOOKUP_PORT,
      useExisting: WorkspacesService,
    },
  ],
  exports: [WORKSPACE_REPOSITORY, WorkspacesService, TENANT_LOOKUP_PORT],
})
export class WorkspacesModule {}
