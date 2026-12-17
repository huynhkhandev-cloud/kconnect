import type { CdpFieldType } from '@kconnect/shared';

export const CDP_AI_REPAIR_PORT = Symbol('CDP_AI_REPAIR_PORT');

export interface CdpAiRepairRequest {
  fieldType: CdpFieldType;
  locale: 'vi' | 'en';
  rawValue: string;
}

export interface CdpAiRepairResult {
  value: string | null;
  confidence: number;
  reason: string;
}

/**
 * Data-minimised AI repair port (docs/23 §1 #6 & §5 stage 5):
 * Receives ONLY the failing cell value + field type (never the whole row!).
 * May return `{ value: null, confidence: 0, reason: 'cannot_fix' }`.
 */
export interface CdpAiRepairPort {
  repairCell(input: CdpAiRepairRequest): Promise<CdpAiRepairResult>;
}
