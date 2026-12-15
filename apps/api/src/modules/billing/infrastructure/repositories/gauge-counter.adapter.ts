import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { measureWorkspaceGaugeFromDb } from '../../../../infrastructure/database/tenant-gauge-counter.util';
import type { GaugeCounterPort } from '../../domain/billing.repository';

@Injectable()
export class GaugeCounterMongoAdapter implements GaugeCounterPort {
  constructor(
    @InjectConnection()
    private readonly connection: Connection,
  ) {}

  async measureGauge(workspaceId: string, featureKey: string): Promise<number> {
    return measureWorkspaceGaugeFromDb(this.connection, workspaceId, featureKey);
  }

  async measureAllGauges(
    workspaceId: string,
    featureKeys: string[],
  ): Promise<Record<string, number>> {
    const entries = await Promise.all(
      featureKeys.map(async (key) => [key, await this.measureGauge(workspaceId, key)] as const),
    );
    return Object.fromEntries(entries);
  }
}
