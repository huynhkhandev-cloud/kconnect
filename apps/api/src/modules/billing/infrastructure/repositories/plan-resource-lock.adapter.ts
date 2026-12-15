import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import type { EntitlementValue } from '@kconnect/shared';
import {
  lockWorkspaceResourcesOverPlanLimits,
  restorePlanLockedWorkspaceResources,
} from '../../../../infrastructure/database/tenant-plan-lock.util';
import type { PlanResourceLockPort } from '../../domain/invoicing.repository';

@Injectable()
export class PlanResourceLockAdapter implements PlanResourceLockPort {
  constructor(
    @InjectConnection()
    private readonly connection: Connection,
  ) {}

  async lockOverLimitResources(
    workspaceId: string,
    targetEntitlements: Record<string, EntitlementValue>,
  ): Promise<Record<string, number>> {
    const summary = await lockWorkspaceResourcesOverPlanLimits(
      this.connection,
      workspaceId,
      targetEntitlements,
    );
    return { ...summary };
  }

  async restoreLockedResources(workspaceId: string): Promise<Record<string, number>> {
    const summary = await restorePlanLockedWorkspaceResources(this.connection, workspaceId);
    return { ...summary };
  }
}
