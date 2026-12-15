import type { SlaStatus, TicketPriority, TicketStatus } from '@kconnect/shared';
import type { BusinessHoursScheduleSnapshot } from '../../settings';
import { computeSlaAtRiskAt, computeSlaDueAt } from './sla-clock.util';
import type { SlaPolicyEntity } from './sla-policy.entity';

export interface SlaEvaluationInput {
  createdAt: Date;
  priority: TicketPriority;
  status: TicketStatus;
  firstResponseAt: Date | null;
  resolvedAt: Date | null;
  pausedAt: Date | null;
  pausedTotalMs: number;
  previousStatus: SlaStatus;
  policy: SlaPolicyEntity;
  schedule: BusinessHoursScheduleSnapshot | null;
  now: Date;
}

export interface SlaEvaluationOutput {
  policyId: string;
  firstResponseDueAt: Date;
  resolutionDueAt: Date;
  status: SlaStatus;
  pausedAt: Date | null;
  pausedTotalMs: number;
  nextCheckAt: Date | null;
  triggeredEvent: {
    status: 'at_risk' | 'breached' | 'met';
    target: 'first_response' | 'resolution';
    dueAt: Date;
  } | null;
}

const SLA_SEVERITY: Record<SlaStatus, number> = {
  none: 0,
  met: 1,
  ok: 2,
  at_risk: 3,
  breached: 4,
};

function evaluateSingleTarget(params: {
  completedAt: Date | null;
  dueAt: Date;
  atRiskAt: Date;
  now: Date;
}): { status: SlaStatus; nextCheckAt: Date | null } {
  if (params.completedAt) {
    return {
      status: params.completedAt.getTime() > params.dueAt.getTime() ? 'breached' : 'met',
      nextCheckAt: null,
    };
  }
  if (params.now.getTime() > params.dueAt.getTime()) {
    return { status: 'breached', nextCheckAt: null };
  }
  if (params.now.getTime() >= params.atRiskAt.getTime()) {
    return { status: 'at_risk', nextCheckAt: params.dueAt };
  }
  return { status: 'ok', nextCheckAt: params.atRiskAt };
}

/**
 * Pure SLA status machine (docs/08-routing-sla-automation.md §5–§6):
 * - Computes due dates from createdAt + target + pausedTotalMs
 * - Pauses clock while status is in policy.pauseOnStatuses (default ['pending'])
 * - Tracks first_response and resolution targets; overall status = worst of the two
 * - Emits transition event ONLY when advancing state (idempotent across repeated ticks!)
 */
export function evaluateTicketSlaState(input: SlaEvaluationInput): SlaEvaluationOutput {
  const target = input.policy.targets[input.priority];
  const isPaused = input.policy.pauseOnStatuses.includes(input.status);
  const pausedAt = isPaused ? (input.pausedAt ?? input.now) : null;

  let effectivePausedMs = input.pausedTotalMs;
  if (!isPaused && input.pausedAt) {
    effectivePausedMs += Math.max(0, input.now.getTime() - input.pausedAt.getTime());
  }

  const clockOpts = {
    businessHoursOnly: input.policy.businessHoursOnly,
    schedule: input.schedule,
    pausedTotalMs: effectivePausedMs,
  };

  const firstResponseDueAt = computeSlaDueAt(
    input.createdAt,
    target.first_response_minutes,
    clockOpts,
  );
  const firstResponseAtRiskAt = computeSlaAtRiskAt(
    input.createdAt,
    target.first_response_minutes,
    input.policy.atRiskThresholdPercent,
    clockOpts,
  );

  const resolutionDueAt = computeSlaDueAt(input.createdAt, target.resolution_minutes, clockOpts);
  const resolutionAtRiskAt = computeSlaAtRiskAt(
    input.createdAt,
    target.resolution_minutes,
    input.policy.atRiskThresholdPercent,
    clockOpts,
  );

  const evalClock = isPaused ? pausedAt! : input.now;
  const fr = evaluateSingleTarget({
    completedAt: input.firstResponseAt,
    dueAt: firstResponseDueAt,
    atRiskAt: firstResponseAtRiskAt,
    now: evalClock,
  });

  const resolvedTimestamp =
    input.status === 'resolved' || input.status === 'closed'
      ? (input.resolvedAt ?? input.now)
      : null;

  const res = evaluateSingleTarget({
    completedAt: resolvedTimestamp,
    dueAt: resolutionDueAt,
    atRiskAt: resolutionAtRiskAt,
    now: evalClock,
  });

  let overallStatus: SlaStatus;
  if (fr.status === 'breached' || res.status === 'breached') {
    overallStatus = 'breached';
  } else if (fr.status === 'at_risk' || res.status === 'at_risk') {
    overallStatus = 'at_risk';
  } else if (resolvedTimestamp !== null) {
    overallStatus = 'met';
  } else {
    overallStatus = 'ok';
  }

  // Never downgrade a previously breached ticket back to ok/met
  if (input.previousStatus === 'breached' && overallStatus !== 'breached') {
    // Allow re-evaluation when priority changed with a longer target? Only if not breached at evalClock.
    // Per docs/08 §6: "a breached target stays 'breached' for reporting" when target is reached.
    if (resolvedTimestamp !== null) {
      overallStatus = 'breached';
    }
  }

  let nextCheckAt: Date | null = null;
  if (!isPaused && resolvedTimestamp === null) {
    const candidates = [fr.nextCheckAt, res.nextCheckAt].filter((d): d is Date => d !== null);
    if (candidates.length > 0) {
      candidates.sort((a, b) => a.getTime() - b.getTime());
      nextCheckAt = candidates[0]!;
    }
  }

  // Trigger transition event strictly once when advancing severity or meeting target
  let triggeredEvent: SlaEvaluationOutput['triggeredEvent'] = null;
  if (overallStatus === 'breached' && input.previousStatus !== 'breached') {
    const breachedTarget = fr.status === 'breached' ? 'first_response' : 'resolution';
    triggeredEvent = {
      status: 'breached',
      target: breachedTarget,
      dueAt: breachedTarget === 'first_response' ? firstResponseDueAt : resolutionDueAt,
    };
  } else if (
    overallStatus === 'at_risk' &&
    SLA_SEVERITY[input.previousStatus] < SLA_SEVERITY.at_risk
  ) {
    const riskTarget = fr.status === 'at_risk' ? 'first_response' : 'resolution';
    triggeredEvent = {
      status: 'at_risk',
      target: riskTarget,
      dueAt: riskTarget === 'first_response' ? firstResponseDueAt : resolutionDueAt,
    };
  } else if (overallStatus === 'met' && input.previousStatus !== 'met') {
    triggeredEvent = {
      status: 'met',
      target: 'resolution',
      dueAt: resolutionDueAt,
    };
  }

  return {
    policyId: input.policy.id,
    firstResponseDueAt,
    resolutionDueAt,
    status: overallStatus,
    pausedAt,
    pausedTotalMs: effectivePausedMs,
    nextCheckAt,
    triggeredEvent,
  };
}
