import { Controller, Get, Inject, Optional } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/auth.decorator';
import { AppConfigService } from '../config/app-config.service';
import { AppError } from '../errors/app-error.util';
import { READINESS_PROBE, type ReadinessProbe, type ReadinessProbeResult } from './readiness.port';

const APP_NAME = 'kconnect-api';
const APP_VERSION = '0.1.0';

@Controller()
@Public()
@SkipThrottle()
export class SystemController {
  constructor(
    private readonly config: AppConfigService,
    @Optional()
    @Inject(READINESS_PROBE)
    private readonly readinessProbe?: ReadinessProbe,
  ) {}

  @Get('health')
  getHealth(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  async getReady(): Promise<{ status: 'ok'; checks: ReadinessProbeResult }> {
    const checks: ReadinessProbeResult = this.readinessProbe
      ? await this.readinessProbe.check()
      : {
          mongodb: 'down',
          redis: this.config.get('REDIS_URL') ? 'down' : 'disabled',
        };

    const isMongoHealthy = checks.mongodb === 'up';
    const isRedisHealthy = checks.redis === 'up' || checks.redis === 'disabled';

    if (!isMongoHealthy || !isRedisHealthy) {
      const details = [
        ...(!isMongoHealthy ? [{ field: 'mongodb', issue: 'unreachable' }] : []),
        ...(!isRedisHealthy ? [{ field: 'redis', issue: 'unreachable' }] : []),
      ];
      throw new AppError(
        'service_unavailable',
        'One or more required dependencies are unavailable',
        details,
      );
    }

    return { status: 'ok', checks };
  }

  @Get('version')
  getVersion(): { name: string; version: string; environment: string } {
    return {
      name: APP_NAME,
      version: APP_VERSION,
      environment: this.config.get('NODE_ENV'),
    };
  }
}
