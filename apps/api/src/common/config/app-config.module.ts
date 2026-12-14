import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppConfigService, ENV_CONFIG } from './app-config.service';
import { validateEnv, type EnvConfig } from './env.config';

@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),
  ],
  providers: [
    {
      provide: ENV_CONFIG,
      useFactory: (): EnvConfig => validateEnv(process.env),
    },
    AppConfigService,
  ],
  exports: [ENV_CONFIG, AppConfigService],
})
export class AppConfigModule {}
