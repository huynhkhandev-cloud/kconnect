import type { INestApplication } from '@nestjs/common';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { AppConfigService } from '../config/app-config.service';

export const JSON_BODY_LIMIT = '1mb';

export function buildAllowedCorsOrigins(dashboardUrl: string): Set<string> {
  const origins = new Set<string>();
  try {
    origins.add(new URL(dashboardUrl).origin);
  } catch {
    // Validated by EnvConfig; ignore malformed fallback safely.
  }
  return origins;
}

export function configureAppSecurity(app: INestApplication, config: AppConfigService): void {
  const expressApp = app.getHttpAdapter().getInstance() as Express;

  if (config.get('TRUST_PROXY')) {
    expressApp.set('trust proxy', 1);
  }

  expressApp.disable('x-powered-by');
  expressApp.use(express.json({ limit: JSON_BODY_LIMIT }));
  expressApp.use(express.urlencoded({ extended: true, limit: JSON_BODY_LIMIT }));

  app.use(
    helmet({
      hsts: {
        maxAge: 31_536_000,
        includeSubDomains: true,
      },
      frameguard: { action: 'deny' },
      noSniff: true,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      contentSecurityPolicy: config.isProduction ? undefined : false,
    }),
  );

  app.use((_req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  const allowedOrigins = buildAllowedCorsOrigins(config.get('DASHBOARD_URL'));

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      // Allow non-browser / same-origin requests without an Origin header
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-Id',
      'X-Widget-Session',
      'Idempotency-Key',
    ],
    exposedHeaders: ['X-Request-Id', 'Retry-After', 'X-Widget-Min-Version'],
  });
}
