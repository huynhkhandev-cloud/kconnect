import { AUTH_USER_LOOKUP, type AuthUserLookupPort } from '../auth/auth-user-lookup.port';
import { timingSafeEqual } from 'node:crypto';
import { Controller, Inject, Get, Headers, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../auth/auth.decorator';
import { verifyAccessToken } from '../auth/jwt-token.util';
import { AppConfigService } from '../config/app-config.service';
import { AppError } from '../errors/app-error.util';
import { MetricsService } from './metrics.service';

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

@Controller()
export class MetricsController {
  constructor(
    private readonly metrics: MetricsService,
    private readonly config: AppConfigService,
    @Inject(AUTH_USER_LOOKUP) private readonly users: AuthUserLookupPort,
  ) {}

  /**
   * Prometheus metrics exposition endpoint (`GET /api/v1/metrics`).
   * Requires either `Authorization: Bearer <METRICS_BEARER_TOKEN>` or an admin JWT.
   */
  @Public()
  @Get('metrics')
  async getMetrics(
    @Headers('authorization') authHeader: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const configuredToken = this.config.get('METRICS_BEARER_TOKEN');
    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';

    const isScraper = Boolean(configuredToken && token && safeEqual(configuredToken, token));
    let authorized = isScraper;
    if (!isScraper && token) {
      try {
        const claims = verifyAccessToken(token, this.config.get('JWT_ACCESS_SECRET'));
        if (claims.role === 'admin' && !claims.sm) {
          const user = await this.users.findAuthSnapshotById(claims.sub);
          authorized =
            user?.status === 'active' && user.role === 'admin' && user.sessionVersion === claims.sv;
        }
      } catch {
        authorized = false;
      }
    }

    if (!authorized) {
      throw new AppError('unauthenticated', 'Metrics endpoint requires scrape token or admin auth');
    }

    res
      .status(HttpStatus.OK)
      .type('text/plain; version=0.0.4; charset=utf-8')
      .send(this.metrics.renderPrometheus(isScraper));
  }
}
