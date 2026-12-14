import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AppConfigService } from '../../common/config/app-config.service';
import type { ReadinessProbe, ReadinessProbeResult } from '../../common/health/readiness.port';

const READY_STATE_CONNECTED = 1;

@Injectable()
export class DatabaseReadinessService implements ReadinessProbe {
  private readonly logger = new Logger(DatabaseReadinessService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly config: AppConfigService,
  ) {}

  async check(): Promise<ReadinessProbeResult> {
    const mongodb = await this.pingMongo();
    const redis = this.config.get('REDIS_URL') ? 'down' : 'disabled';
    return { mongodb, redis };
  }

  private async pingMongo(): Promise<'up' | 'down'> {
    if (Number(this.connection.readyState) !== READY_STATE_CONNECTED || !this.connection.db) {
      return 'down';
    }
    try {
      await this.connection.db.admin().ping();
      return 'up';
    } catch (err) {
      this.logger.warn({ err }, 'MongoDB readiness ping failed');
      return 'down';
    }
  }
}
