import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditModule } from '../audit';
import { SupportPolicyController } from './presentation/support-policy.controller';
import { SupportPolicyService } from './application/support-policy.service';
import { SupportAuditInterceptor } from './presentation/support-audit.interceptor';
import { SUPPORT_ACCESS } from '../../common/tenancy/support-access.port';
import { SupportSessionsController } from './presentation/support-sessions.controller';
import { SupportSessionService } from './application/support-session.service';
import { SUPPORT_SESSIONS } from './domain/support-session.repository';
import { SupportSessionMongoRepository } from './infrastructure/support-session.mongo-repository';
import { SupportSessionSchema } from './infrastructure/support-session.schema';
import { WorkspaceRetentionService } from './application/workspace-retention.service';
import { WORKSPACE_DATA } from '../../common/tenancy/workspace-data.port';
import { WorkspaceDataAdapter } from '../../infrastructure/database/workspace-data.adapter';
import { WorkspaceLifecycleService } from './application/workspace-lifecycle.service';
import { WorkspaceExportsController } from './presentation/workspace-exports.controller';
import { WORKSPACE_EXPORTS } from './domain/workspace-export.repository';
import { WorkspaceExportMongoRepository } from './infrastructure/workspace-export.mongo-repository';
import { WorkspaceExportSchema } from './infrastructure/workspace-export.schema';
import {
  insightModels,
  PlatformInsightsMongoRepository,
} from './infrastructure/platform-insights.mongo-repository';
import { PLATFORM_INSIGHTS } from './domain/platform-insights.repository';
import { PlatformInsightsController } from './presentation/platform-insights.controller';
import { PlatformInsightsService } from './application/platform-insights.service';
import { AdminWorkspacesService } from './application/admin-workspaces.service';
import { AdminWorkspacesController } from './presentation/admin-workspaces.controller';
import { AdminInvoicesController } from './presentation/admin-invoices.controller';
import { AdminInvoicesService } from './application/admin-invoices.service';
import { AdminUsersController } from './presentation/admin-users.controller';
import { AdminUsersService } from './application/admin-users.service';
import { WorkspacesModule } from '../workspaces';
import { AdminCatalogController } from './presentation/admin-catalog.controller';
import { AdminCatalogService } from './application/admin-catalog.service';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditSchema, ElevationSchema } from './infrastructure/platform.schema';
import { PLATFORM_POLICY } from '../../common/config/platform-policy.port';
import { SettingsService } from './application/settings.service';
import { SETTINGS_REPOSITORY } from './domain/settings.repository';
import { AnnouncementSchema, PolicySchema } from './infrastructure/policy.schema';
import { SettingsMongoRepository } from './infrastructure/settings.mongo-repository';
import {
  PlatformSettingsController,
  PlatformNoticesController,
} from './presentation/platform-settings.controller';
import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { BillingModule } from '../billing';
import { UsersModule } from '../users';
import { PlatformService } from './application/platform.service';
import { PLATFORM_REPOSITORY } from './domain/platform.repository';
import { PlatformMongoRepository } from './infrastructure/platform.mongo-repository';
import { PlatformController } from './presentation/platform.controller';
import { PlatformGuard } from './presentation/platform.guard';

@Global()
@Module({
  imports: [
    AuditModule,
    UsersModule,
    WorkspacesModule,
    AuthModule,
    BillingModule,
    MongooseModule.forFeature([
      ...insightModels,
      { name: 'SupportSession', schema: SupportSessionSchema },
      { name: 'WorkspaceExport', schema: WorkspaceExportSchema },
      { name: 'PlatformPolicy', schema: PolicySchema },
      { name: 'PlatformAnnouncement', schema: AnnouncementSchema },
      { name: 'PlatformAudit', schema: AuditSchema },
      { name: 'PlatformElevation', schema: ElevationSchema },
    ]),
  ],
  controllers: [
    SupportPolicyController,
    SupportSessionsController,
    WorkspaceExportsController,
    PlatformInsightsController,
    AdminWorkspacesController,
    AdminInvoicesController,
    AdminUsersController,
    AdminCatalogController,
    PlatformController,
    PlatformSettingsController,
    PlatformNoticesController,
  ],
  providers: [
    SupportPolicyService,
    { provide: APP_INTERCEPTOR, useClass: SupportAuditInterceptor },
    SupportSessionService,
    { provide: SUPPORT_SESSIONS, useClass: SupportSessionMongoRepository },
    { provide: SUPPORT_ACCESS, useExisting: SupportSessionService },
    { provide: WORKSPACE_DATA, useClass: WorkspaceDataAdapter },
    WorkspaceLifecycleService,
    WorkspaceRetentionService,
    { provide: WORKSPACE_EXPORTS, useClass: WorkspaceExportMongoRepository },
    PlatformInsightsService,
    { provide: PLATFORM_INSIGHTS, useClass: PlatformInsightsMongoRepository },
    AdminWorkspacesService,
    AdminInvoicesService,
    AdminUsersService,
    AdminCatalogService,
    SettingsService,
    SettingsMongoRepository,
    { provide: SETTINGS_REPOSITORY, useExisting: SettingsMongoRepository },
    { provide: PLATFORM_POLICY, useExisting: SettingsMongoRepository },
    PlatformGuard,
    PlatformService,
    { provide: PLATFORM_REPOSITORY, useClass: PlatformMongoRepository },
  ],
  exports: [SUPPORT_ACCESS, PlatformService, PLATFORM_POLICY],
})
export class PlatformModule {}
