import {
  DEFAULT_FREE_PLAN_CODE,
  INITIAL_FEATURE_CATALOG,
  INITIAL_PLANS_SEED,
  RESTRICTED_PLAN_CODE,
} from './billing-catalog.constants';
import type { FeatureEntity, PlanEntity } from './billing.entity';
import {
  getCalendarMonthPeriod,
  isUnlimited,
  resolvePlanVersionEntitlements,
  validateEntitlementValueForType,
  validatePlanArchivingRules,
  validatePlanEntitlementsMap,
  validatePlanPublishingRules,
} from './plan-validation.util';

const catalogEntities: FeatureEntity[] = INITIAL_FEATURE_CATALOG.map((f, idx) => ({
  id: `6571a1f2c3d4e5f60718${String(idx).padStart(4, '0')}`,
  ...f,
  createdAt: new Date(),
  updatedAt: new Date(),
  version: 1,
}));

function makePlan(code: string, overrides: Partial<PlanEntity> = {}): PlanEntity {
  const seed = INITIAL_PLANS_SEED.find((p) => p.code === code) ?? INITIAL_PLANS_SEED[0]!;
  return {
    id: `6571b1f2c3d4e5f60718000${seed.sort % 10}`,
    code: seed.code,
    name: seed.name,
    description: seed.description,
    status: seed.status,
    visibility: seed.visibility,
    trialDays: seed.trialDays,
    isDefaultPlan: seed.isDefaultPlan,
    sort: seed.sort,
    entitlements: { ...seed.entitlements },
    planVersion: 1,
    versionHistory: [{ version: 1, entitlements: { ...seed.entitlements }, savedAt: new Date() }],
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
    ...overrides,
  };
}

describe('S6.5 plan-validation.util pure domain tests', () => {
  it('validates every feature type including -1 unlimited, enums, and sets', () => {
    expect(validateEntitlementValueForType('flag', true)).toBeNull();
    expect(validateEntitlementValueForType('flag', 1)).not.toBeNull();

    expect(validateEntitlementValueForType('gauge', -1)).toBeNull();
    expect(validateEntitlementValueForType('gauge', 0)).toBeNull();
    expect(validateEntitlementValueForType('gauge', -2)).not.toBeNull();
    expect(validateEntitlementValueForType('meter', 10.5)).not.toBeNull();

    expect(validateEntitlementValueForType('enum', 'basic', ['none', 'basic'])).toBeNull();
    expect(validateEntitlementValueForType('enum', 'ultra', ['none', 'basic'])).not.toBeNull();

    expect(
      validateEntitlementValueForType(
        'set',
        ['manual', 'round_robin'],
        ['manual', 'round_robin', 'least_loaded'],
      ),
    ).toBeNull();
    expect(
      validateEntitlementValueForType('set', ['manual', 'bogus'], ['manual', 'round_robin']),
    ).not.toBeNull();

    expect(isUnlimited(-1)).toBe(true);
    expect(isUnlimited(100)).toBe(false);
  });

  it('validates plan publishing rules: full feature coverage, exactly one default plan, active restricted plan', () => {
    const freePlan = makePlan(DEFAULT_FREE_PLAN_CODE, { id: '6571b1f2c3d4e5f607180001' });
    const restrictedPlan = makePlan(RESTRICTED_PLAN_CODE, { id: '6571b1f2c3d4e5f607180002' });
    const starterDraft = makePlan('starter', {
      id: '6571b1f2c3d4e5f607180003',
      status: 'draft',
    });

    expect(
      validatePlanPublishingRules({
        targetPlan: starterDraft,
        allPlans: [freePlan, restrictedPlan, starterDraft],
        catalog: catalogEntities,
      }),
    ).toEqual([]);

    // Missing restricted plan -> rejected
    const missingRestricted = validatePlanPublishingRules({
      targetPlan: starterDraft,
      allPlans: [freePlan, starterDraft],
      catalog: catalogEntities,
    });
    expect(missingRestricted.some((e) => e.includes('restricted'))).toBe(true);

    // Missing a feature key -> rejected
    const brokenEntitlements = { ...starterDraft.entitlements };
    delete brokenEntitlements.seats;
    const issues = validatePlanEntitlementsMap(brokenEntitlements, catalogEntities);
    expect(issues.some((i) => i.featureKey === 'seats')).toBe(true);

    // Archiving default Free plan or restricted pseudo-plan -> rejected
    expect(validatePlanArchivingRules(freePlan)).not.toBeNull();
    expect(validatePlanArchivingRules(restrictedPlan)).not.toBeNull();
    expect(validatePlanArchivingRules(starterDraft)).toBeNull();
  });

  it('resolves grandfathered historical plan versions and calendar month boundaries accurately', () => {
    const starterSeed = INITIAL_PLANS_SEED[1]!;
    const starterV1 = { ...starterSeed.entitlements, seats: 5 };
    const starterV2 = { ...starterSeed.entitlements, seats: 8 };
    const plan = makePlan('starter', {
      planVersion: 2,
      entitlements: starterV2,
      versionHistory: [
        { version: 1, entitlements: starterV1, savedAt: new Date('2026-01-01T00:00:00Z') },
        { version: 2, entitlements: starterV2, savedAt: new Date('2026-06-01T00:00:00Z') },
      ],
    });

    expect(resolvePlanVersionEntitlements(plan, 1).seats).toBe(5);
    expect(resolvePlanVersionEntitlements(plan, 2).seats).toBe(8);

    const period = getCalendarMonthPeriod(new Date('2026-12-15T14:22:00Z'));
    expect(period.periodStart.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(period.periodEnd.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(period.periodKey).toBe('2026-12');
  });
});
