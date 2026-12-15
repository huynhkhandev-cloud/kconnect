import type { ConditionGroupDto, SlaTargetsByPriorityDto, TicketStatus } from '@kconnect/shared';

export interface SlaPolicyEntity {
  id: string;
  name: string;
  isDefault: boolean;
  isActive: boolean;
  conditions: ConditionGroupDto | null;
  targets: SlaTargetsByPriorityDto;
  businessHoursOnly: boolean;
  businessHoursId: string | null;
  atRiskThresholdPercent: number;
  pauseOnStatuses: TicketStatus[];
  createdAt: Date;
  updatedAt: Date;
}
