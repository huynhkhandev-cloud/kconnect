import { ExecutionContext, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthGuard } from './common/auth/auth.guard';
import { RolesGuard } from './common/auth/roles.guard';
import { EntitlementGuard } from './common/billing/entitlement.guard';
import { AppConfigModule } from './common/config/app-config.module';
import { AppConfigService } from './common/config/app-config.service';
import { AppExceptionFilter } from './common/errors/app-exception.filter';
import { SystemController } from './common/health/system.controller';
import { HttpThrottlerGuard } from './common/http/http-throttler.guard';
import { ResponseEnvelopeInterceptor } from './common/http/response-envelope.interceptor';
import { THROTTLE_PROFILE_KEY } from './common/http/throttle-profile.decorator';
import { LoggingModule } from './common/logging/logging.module';
import { RequestIdMiddleware } from './common/logging/request-id.middleware';
import { MetricsMiddleware } from './common/observability/metrics.middleware';
import { ObservabilityModule } from './common/observability/observability.module';
import { ResolvedTenantInterceptor } from './common/tenancy/resolved-tenant.interceptor';
import { TenantContextMiddleware } from './common/tenancy/tenant-context.middleware';
import { TenantGuard } from './common/tenancy/tenant.guard';
import { WorkspaceStatusGuard } from './common/tenancy/workspace-status.guard';
import { DatabaseModule } from './infrastructure/database/database.module';
import { MailModule } from './infrastructure/mail/mail.module';
import { OutboxModule } from './infrastructure/outbox/outbox.module';
import { StorageModule } from './infrastructure/storage/storage.module';
import { AiClassificationModule } from './modules/ai-classification';
import { AiKnowledgeModule } from './modules/ai-knowledge';
import { AuditModule } from './modules/audit';
import { AuthModule } from './modules/auth';
import { AutomationModule } from './modules/automation';
import { MaintenanceGuard, PlatformModule } from './modules/platform-admin';
import { BillingModule } from './modules/billing';
import { CampaignsModule } from './modules/campaigns';
import { CdpModule } from './modules/cdp';
import { ChannelsModule } from './modules/channels';
import { ContactsModule } from './modules/contacts';
import { CsatModule } from './modules/csat';
import { EmailChannelModule } from './modules/email-channel';
import { FilesModule } from './modules/files';
import { IntegrationsModule } from './modules/integrations';
import { KbModule } from './modules/kb';
import { NotificationsModule } from './modules/notifications';
import { PrivacyModule } from './modules/privacy';
import { RealtimeModule } from './modules/realtime';
import { ReportsModule } from './modules/reports';
import { RoutingModule } from './modules/routing';
import { SettingsModule } from './modules/settings';
import { SlaModule } from './modules/sla';
import { SocialChannelsModule } from './modules/social-channels';
import { TeamsModule } from './modules/teams';
import { TicketsModule } from './modules/tickets';
import { UsersModule } from './modules/users';
import { WidgetModule } from './modules/widget';
import { WorkspacesModule } from './modules/workspaces';

@Module({
  imports: [
    AppConfigModule,
    LoggingModule,
    ObservabilityModule,
    EventEmitterModule.forRoot(),
    DatabaseModule,
    MailModule,
    StorageModule,
    OutboxModule,
    AuditModule,
    UsersModule,
    WorkspacesModule,
    BillingModule,
    CdpModule,
    CampaignsModule,
    PlatformModule,
    TeamsModule,
    ChannelsModule,
    ContactsModule,
    TicketsModule,
    FilesModule,
    SettingsModule,
    RoutingModule,
    SlaModule,
    AutomationModule,
    RealtimeModule,
    NotificationsModule,
    WidgetModule,
    EmailChannelModule,
    SocialChannelsModule,
    CsatModule,
    ReportsModule,
    PrivacyModule,
    AiClassificationModule,
    AiKnowledgeModule,
    KbModule,
    IntegrationsModule,
    AuthModule,
    ThrottlerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [
          {
            name: 'default',
            ttl: 60_000,
            limit: (ctx: ExecutionContext) => {
              const handler = ctx.getHandler();
              const profile = Reflect.getMetadata(THROTTLE_PROFILE_KEY, handler) as
                string | undefined;
              if (profile === 'login') {
                return config.get('RATE_LIMIT_LOGIN_PER_MIN');
              }
              return config.get('RATE_LIMIT_GENERAL_PER_MIN');
            },
          },
        ],
      }),
    }),
  ],
  controllers: [SystemController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: HttpThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: MaintenanceGuard,
    },
    {
      provide: APP_GUARD,
      useClass: TenantGuard,
    },
    {
      provide: APP_GUARD,
      useClass: WorkspaceStatusGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_GUARD,
      useClass: EntitlementGuard,
    },
    {
      provide: APP_FILTER,
      useClass: AppExceptionFilter,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResolvedTenantInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseEnvelopeInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware, MetricsMiddleware, TenantContextMiddleware).forRoutes('*');
  }
}
