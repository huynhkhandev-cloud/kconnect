import { Global, Logger, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import mongoose, { type Connection } from 'mongoose';
import { AppConfigService } from '../../common/config/app-config.service';
import { READINESS_PROBE } from '../../common/health/readiness.port';
import { DatabaseReadinessService } from './database-readiness.service';

mongoose.set('sanitizeFilter', true);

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
        serverSelectionTimeoutMS: config.isTest ? 2_000 : 5_000,
        retryAttempts: config.isTest ? 1 : 5,
        retryDelay: config.isTest ? 100 : 1_000,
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
  ],
  exports: [MongooseModule, READINESS_PROBE, DatabaseReadinessService],
})
export class DatabaseModule {}
