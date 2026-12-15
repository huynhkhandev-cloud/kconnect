import type { ConditionGroupDto, SlaTargetsByPriorityDto, TicketStatus } from '@kconnect/shared';
import type { SlaPolicyEntity } from './sla-policy.entity';

export const SLA_POLICY_REPOSITORY = Symbol('SLA_POLICY_REPOSITORY');

export interface CreateSlaPolicyData {
  name: string;
  isDefault: boolean;
  isActive: boolean;
  conditions: ConditionGroupDto | null;
  targets: SlaTargetsByPriorityDto;
  businessHoursOnly: boolean;
  businessHoursId: string | null;
  atRiskThresholdPercent: number;
  pauseOnStatuses: TicketStatus[];
}

export interface UpdateSlaPolicyData {
  name?: string;
  isDefault?: boolean;
  isActive?: boolean;
  conditions?: ConditionGroupDto | null;
  targets?: SlaTargetsByPriorityDto;
  businessHoursOnly?: boolean;
  businessHoursId?: string | null;
  atRiskThresholdPercent?: number;
  pauseOnStatuses?: TicketStatus[];
}

export interface SlaPolicyRepository {
  findAll(includeInactive?: boolean): Promise<SlaPolicyEntity[]>;
  findById(id: string): Promise<SlaPolicyEntity | null>;
  findDefault(): Promise<SlaPolicyEntity | null>;
  create(data: CreateSlaPolicyData): Promise<SlaPolicyEntity>;
  update(id: string, patch: UpdateSlaPolicyData): Promise<SlaPolicyEntity | null>;
  clearDefaultExcept(id: string): Promise<void>;
  delete(id: string): Promise<boolean>;
}
