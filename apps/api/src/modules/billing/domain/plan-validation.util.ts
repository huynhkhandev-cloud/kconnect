import type { EntitlementValue, FeatureType } from '@kconnect/shared';
import { RESTRICTED_PLAN_CODE } from './billing-catalog.constants';
import type { FeatureEntity, PlanEntity } from './billing.entity';

export interface EntitlementValidationIssue {
  featureKey: string;
  reason: string;
}

export function validateEntitlementValueForType(
  type: FeatureType,
  value: unknown,
  allowedValues?: string[] | null,
): string | null {
  switch (type) {
    case 'flag':
      return typeof value === 'boolean' ? null : 'must be a boolean';
    case 'gauge':
    case 'size':
    case 'meter':
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        return 'must be an integer (-1 for unlimited or >= 0)';
      }
      if (value < -1) {
        return 'must be -1 (unlimited) or >= 0';
      }
      return null;
    case 'enum':
      if (typeof value !== 'string' || value.trim().length === 0) {
        return 'must be a non-empty string enum value';
      }
      if (allowedValues && allowedValues.length > 0 && !allowedValues.includes(value)) {
        return `must be one of: ${allowedValues.join(', ')}`;
      }
      return null;
    case 'set':
      if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
        return 'must be an array of strings';
      }
      if (allowedValues && allowedValues.length > 0) {
        const invalid = value.filter((v) => !allowedValues.includes(v));
        if (invalid.length > 0) {
          return `contains unsupported values: ${invalid.join(', ')}`;
        }
      }
      return null;
  }
}

export function validatePlanEntitlementsMap(
  entitlements: Record<string, EntitlementValue>,
  catalog: readonly Pick<FeatureEntity, 'key' | 'type' | 'allowedValues'>[],
): EntitlementValidationIssue[] {
  const issues: EntitlementValidationIssue[] = [];
  const byKey = new Map(catalog.map((f) => [f.key, f]));

  for (const feature of catalog) {
    if (!(feature.key in entitlements)) {
      issues.push({
        featureKey: feature.key,
        reason: 'missing required feature entitlement value',
      });
      continue;
    }
    const err = validateEntitlementValueForType(
      feature.type,
      entitlements[feature.key],
      feature.allowedValues,
    );
    if (err) {
      issues.push({ featureKey: feature.key, reason: err });
    }
  }

  for (const key of Object.keys(entitlements)) {
    if (!byKey.has(key)) {
      issues.push({ featureKey: key, reason: 'unknown feature key not in catalog' });
    }
  }

  return issues;
}

export function validatePlanPublishingRules(params: {
  targetPlan: PlanEntity;
  allPlans: readonly PlanEntity[];
  catalog: readonly Pick<FeatureEntity, 'key' | 'type' | 'allowedValues'>[];
}): string[] {
  const errors: string[] = [];
  const entitlementIssues = validatePlanEntitlementsMap(
    params.targetPlan.entitlements,
    params.catalog,
  );
  for (const issue of entitlementIssues) {
    errors.push(`entitlements.${issue.featureKey}: ${issue.reason}`);
  }

  const simulatedPlans = params.allPlans.map((p) =>
    p.id === params.targetPlan.id ? { ...params.targetPlan, status: 'active' as const } : p,
  );
  if (!simulatedPlans.some((p) => p.id === params.targetPlan.id)) {
    simulatedPlans.push({ ...params.targetPlan, status: 'active' as const });
  }

  const activeDefaultPlans = simulatedPlans.filter((p) => p.status === 'active' && p.isDefaultPlan);
  if (activeDefaultPlans.length !== 1) {
    errors.push(
      `publishing requires exactly one active default plan (found ${activeDefaultPlans.length})`,
    );
  }

  const hasRestricted = simulatedPlans.some(
    (p) => p.code === RESTRICTED_PLAN_CODE && p.status === 'active',
  );
  if (!hasRestricted) {
    errors.push(`publishing requires an active '${RESTRICTED_PLAN_CODE}' pseudo-plan`);
  }

  return errors;
}

export function validatePlanArchivingRules(plan: PlanEntity): string | null {
  if (plan.isDefaultPlan) {
    return 'Cannot archive the default Free plan while it is marked as is_default_plan';
  }
  if (plan.code === RESTRICTED_PLAN_CODE) {
    return `Cannot archive the system '${RESTRICTED_PLAN_CODE}' pseudo-plan`;
  }
  return null;
}

/**
 * Resolves the entitlement map for a given plan version (supporting grandfathered subscribers).
 */
export function resolvePlanVersionEntitlements(
  plan: PlanEntity,
  planVersion: number,
): Record<string, EntitlementValue> {
  if (plan.planVersion === planVersion) {
    return plan.entitlements;
  }
  const historical = plan.versionHistory.find((entry) => entry.version === planVersion);
  return historical ? historical.entitlements : plan.entitlements;
}

/**
 * Computes the UTC calendar month boundaries [start, end) for period-less Free plans.
 */
export function getCalendarMonthPeriod(referenceDate: Date): {
  periodStart: Date;
  periodEnd: Date;
  periodKey: string;
} {
  const year = referenceDate.getUTCFullYear();
  const month = referenceDate.getUTCMonth();
  const periodStart = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  const periodEnd = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0));
  const periodKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  return { periodStart, periodEnd, periodKey };
}

export function isUnlimited(value: EntitlementValue | undefined): boolean {
  return typeof value === 'number' && value === -1;
}

export function resolveNumericLimit(value: EntitlementValue | undefined): number {
  if (typeof value === 'number') {
    return value;
  }
  return 0;
}
