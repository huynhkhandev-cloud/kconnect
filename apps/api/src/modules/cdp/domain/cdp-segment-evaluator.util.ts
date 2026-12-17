import type { SegmentCondition } from '@kconnect/shared';
import type { CdpConsentEntity, CdpCustomerEntity } from './cdp.entity';

/**
 * Pure segment condition evaluator (S9.7, docs/23 §7).
 * Supports attributes, tags, and channel consent checks.
 */
export function matchesSegmentCondition(
  customer: CdpCustomerEntity,
  consents: readonly CdpConsentEntity[],
  cond: SegmentCondition,
): boolean {
  if (cond.op === 'has_tag') {
    return typeof cond.value === 'string' && customer.tags.includes(cond.value);
  }
  if (cond.op === 'consent_opted_in') {
    const channel = cond.field;
    const purpose = typeof cond.value === 'string' ? cond.value : 'marketing';
    return consents.some(
      (c) => c.channel === channel && c.purpose === purpose && c.status === 'opted_in',
    );
  }

  const actual = customer.attributes[cond.field];
  switch (cond.op) {
    case 'exists':
      return actual !== undefined && actual !== null && actual !== '';
    case 'eq':
      return actual === cond.value;
    case 'neq':
      return actual !== cond.value;
    case 'contains':
      return (
        typeof actual === 'string' &&
        typeof cond.value === 'string' &&
        actual.toLowerCase().includes(cond.value.toLowerCase())
      );
    case 'gt':
      return typeof actual === 'number' && typeof cond.value === 'number' && actual > cond.value;
    case 'gte':
      return typeof actual === 'number' && typeof cond.value === 'number' && actual >= cond.value;
    case 'lt':
      return typeof actual === 'number' && typeof cond.value === 'number' && actual < cond.value;
    case 'lte':
      return typeof actual === 'number' && typeof cond.value === 'number' && actual <= cond.value;
    case 'in':
      return Array.isArray(cond.value) && cond.value.includes(actual);
    default:
      return false;
  }
}

export function evaluateCustomerAgainstSegment(params: {
  customer: CdpCustomerEntity;
  consents: readonly CdpConsentEntity[];
  match: 'all' | 'any';
  conditions: readonly SegmentCondition[];
}): boolean {
  if (params.customer.status !== 'active') return false;
  if (params.conditions.length === 0) return true;
  if (params.match === 'all') {
    return params.conditions.every((c) =>
      matchesSegmentCondition(params.customer, params.consents, c),
    );
  }
  return params.conditions.some((c) =>
    matchesSegmentCondition(params.customer, params.consents, c),
  );
}
