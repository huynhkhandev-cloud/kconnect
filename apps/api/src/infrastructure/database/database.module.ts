import { TENANT_OWNED_COLLECTIONS } from './tenant-migration.util';
import { tenantScopedPlugin } from './tenant-scoped.util';
import { Global, Logger, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import mongoose, { type Connection } from 'mongoose';
import { AppConfigService } from '../../common/config/app-config.service';
import { READINESS_PROBE } from '../../common/health/readiness.port';
import { JOB_LOCK_PORT } from '../../common/jobs/job-lock.port';
import { DatabaseReadinessService } from './database-readiness.service';
import { DatabaseJobLockAdapter } from './job-lock.adapter';

mongoose.set('sanitizeFilter', true);
// Share the session across repository calls inside Connection.transaction().
mongoose.set('transactionAsyncLocalStorage', true);

const dbLogger = new Logger('DatabaseModule');

@Global()
@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        uri: config.get('MONGODB_URI'),
        dbName: config.get('MONGODB_DB_NAME'),
        autoIndex: !config.isProduction,
        serverSelectionTimeoutMS: 5_000,
        retryAttempts: config.isTest ? 3 : 5,
        retryDelay: config.isTest ? 200 : 1_000,
        lazyConnection: true,
        onConnectionCreate: (connection: Connection): void => {
          connection.on('error', (err: Error) => {
            if (!config.isTest) {
              dbLogger.error({ err: err.message }, 'MongoDB connection error');
            }
          });
        },
        connectionFactory: (connection: Connection): Connection => {
          connection.set('sanitizeFilter', true);
          // Channels and attachments implement their own public lookup and storage scopes.
          const scopedCollections = new Set<string>([
            ...TENANT_OWNED_COLLECTIONS.filter(
              (name) => name !== 'channels' && name !== 'attachments',
            ),
            'notification_preferences',
          ]);
          connection.plugin((schema) => {
            if (scopedCollections.has(schema.get('collection') ?? ''))
              schema.plugin(tenantScopedPlugin, { allowLegacy: true });
          });
          return connection;
        },
      }),
    }),
  ],
  providers: [
    DatabaseReadinessService,
    {
      provide: READINESS_PROBE,
      useExisting: DatabaseReadinessService,
    },
    DatabaseJobLockAdapter,
    {
      provide: JOB_LOCK_PORT,
      useExisting: DatabaseJobLockAdapter,
    },
  ],
  exports: [MongooseModule, READINESS_PROBE, DatabaseReadinessService, JOB_LOCK_PORT],
})
export class DatabaseModule {}
