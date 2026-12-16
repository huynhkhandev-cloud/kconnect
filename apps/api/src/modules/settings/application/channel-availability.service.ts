import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import {
  TENANT_LOOKUP_PORT,
  type TenantLookupPort,
} from '../../../common/tenancy/tenant-lookup.port';
import { Inject, Injectable } from '@nestjs/common';
import {
  TEAM_MEMBERSHIP_LOOKUP,
  type TeamMembershipLookupPort,
} from '../../../common/auth/team-membership-lookup.port';
import { TEAM_REPOSITORY, type TeamRepository } from '../../teams';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  BUSINESS_HOURS_REPOSITORY,
  type BusinessHoursRepository,
} from '../domain/business-hours.repository';
import { isOpenAt } from '../domain/business-hours.util';

export interface ChannelAvailabilitySnapshot {
  isWithinBusinessHours: boolean;
  hasOnlineAgent: boolean;
  isOnline: boolean;
}

/**
 * Computes live widget availability (`is_online = within business hours AND >= 1 online agent`, T1.12.2).
 */
@Injectable()
export class ChannelAvailabilityService {
  constructor(
    @Inject(BUSINESS_HOURS_REPOSITORY)
    private readonly businessHoursRepo: BusinessHoursRepository,
    @Inject(TEAM_REPOSITORY)
    private readonly teamRepo: TeamRepository,
    @Inject(TEAM_MEMBERSHIP_LOOKUP)
    private readonly teamLookup: TeamMembershipLookupPort,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    @Inject(TENANT_LOOKUP_PORT) private readonly workspaces: TenantLookupPort,
  ) {}

  async evaluate(teamId: string | null, now = new Date()): Promise<ChannelAvailabilitySnapshot> {
    let schedule = null;
    if (teamId) {
      const team = await this.teamRepo.findById(teamId);
      if (team?.businessHoursId) {
        schedule = await this.businessHoursRepo.findById(team.businessHoursId);
      }
    }
    if (!schedule) {
      schedule = await this.businessHoursRepo.findDefault();
    }

    const isWithinBusinessHours = schedule ? isOpenAt(now, schedule) : true;
    const hasOnlineAgent = await this.hasOnlineAgentForTeam(teamId);

    return {
      isWithinBusinessHours,
      hasOnlineAgent,
      isOnline: isWithinBusinessHours && hasOnlineAgent,
    };
  }

  private async hasOnlineAgentForTeam(teamId: string | null): Promise<boolean> {
    const workspaceId = TenantContext.get()?.workspaceId;
    if (workspaceId) {
      const team = teamId ? await this.teamLookup.findUserIdsByTeamId(teamId) : undefined;
      return this.workspaces.hasOnlineMember(workspaceId, team);
    }
    if (teamId) {
      const memberIds = await this.teamLookup.findUserIdsByTeamId(teamId);
      if (memberIds.length === 0) {
        return false;
      }
      const members = await this.userRepo.findByIds(memberIds);
      return members.some((u) => u.status === 'active' && u.availability === 'online');
    }

    const activeOnline = await this.userRepo.list({
      status: 'active',
      availability: 'online',
      page: 1,
      limit: 1,
    });
    return activeOnline.items.length > 0;
  }
}
