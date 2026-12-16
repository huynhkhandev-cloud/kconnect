import type { INestApplication } from '@nestjs/common';
import { Logger } from 'nestjs-pino';
import { AppConfigService } from './common/config/app-config.service';
import { platformRoutes } from './modules/platform-admin/presentation/platform-openapi.util';
import { mountOpenApiDocs } from './common/http/openapi.util';
import { configureAppSecurity } from './common/security/security.config';

export const API_PREFIX = 'api/v1';

export function configureApplication(app: INestApplication): void {
  const config = app.get(AppConfigService);

  app.useLogger(app.get(Logger));
  app.setGlobalPrefix(API_PREFIX);
  app.enableShutdownHooks();

  configureAppSecurity(app, config);
  mountOpenApiDocs(app, { enabled: !config.isProduction, extraRoutes: platformRoutes });
}
