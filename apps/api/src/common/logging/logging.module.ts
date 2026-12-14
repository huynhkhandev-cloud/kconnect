import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { AppConfigService } from '../config/app-config.service';
import { createPinoHttpOptions } from './logging.config';

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        pinoHttp: createPinoHttpOptions(config.get('LOG_LEVEL')),
      }),
    }),
  ],
  exports: [LoggerModule],
})
export class LoggingModule {}
