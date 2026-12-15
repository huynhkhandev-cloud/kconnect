import type { ConditionGroupDto, ConditionItemDto } from '@kconnect/shared';
import { isSafeRegexPattern, testSafeRegex } from './safe-regex.util';

export interface RuleEvaluationContext {
  ticket?: {
    priority?: string | null;
    category_id?: string | null;
    tag_ids?: string[];
    subject?: string | null;
    status?: string | null;
    custom_fields?: Record<string, unknown>;
    language?: string | null;
  };
  message?: {
    content?: string | null;
    has_attachments?: boolean;
  };
  channel?: {
    id?: string | null;
    type?: string | null;
  };
  source?: {
    page_url?: string | null;
    referrer?: string | null;
    country?: string | null;
    device_type?: string | null;
  };
  contact?: {
    email?: string | null;
    email_domain?: string | null;
    is_identity_verified?: boolean;
    tag_ids?: string[];
    custom_fields?: Record<string, unknown>;
    ticket_count?: number;
    is_returning?: boolean;
  };
  time?: {
    is_within_business_hours?: boolean;
    weekday?: number;
    hour?: number;
  };
  event?: {
    from?: string | null;
    to?: string | null;
  };
}

export type FieldResolver = (subPath: string[], ctx: RuleEvaluationContext) => unknown;

export class ConditionEvaluatorRegistry {
  private readonly resolvers = new Map<string, FieldResolver>();

  constructor() {
    this.registerDefaults();
  }

  registerNamespace(namespace: string, resolver: FieldResolver): void {
    this.resolvers.set(namespace, resolver);
  }

  resolveField(fieldPath: string, ctx: RuleEvaluationContext): unknown {
    const parts = fieldPath.split('.');
    const namespace = parts[0];
    if (!namespace || parts.length < 2) {
      return undefined;
    }
    const resolver = this.resolvers.get(namespace);
    if (!resolver) {
      return undefined;
    }
    return resolver(parts.slice(1), ctx);
  }

  evaluateItem(item: ConditionItemDto, ctx: RuleEvaluationContext): boolean {
    const actual = this.resolveField(item.field, ctx);
    return evaluateOperator(item.operator, actual, item.value);
  }

  evaluateGroup(group: ConditionGroupDto, ctx: RuleEvaluationContext): boolean {
    if (group.items.length === 0) {
      return true;
    }
    if (group.match === 'any') {
      return group.items.some((item) => this.evaluateItem(item, ctx));
    }
    return group.items.every((item) => this.evaluateItem(item, ctx));
  }

  private registerDefaults(): void {
    this.registerNamespace('ticket', (sub, ctx) => {
      const t = ctx.ticket;
      if (!t) return undefined;
      if (sub[0] === 'custom_fields' && sub.length >= 2) {
        return t.custom_fields?.[sub.slice(1).join('.')];
      }
      return (t as Record<string, unknown>)[sub[0]!];
    });

    this.registerNamespace('message', (sub, ctx) => {
      const m = ctx.message;
      if (!m) return undefined;
      return (m as Record<string, unknown>)[sub[0]!];
    });

    this.registerNamespace('channel', (sub, ctx) => {
      const ch = ctx.channel;
      if (!ch) return undefined;
      return (ch as Record<string, unknown>)[sub[0]!];
    });

    this.registerNamespace('source', (sub, ctx) => {
      const s = ctx.source;
      if (!s) return undefined;
      return (s as Record<string, unknown>)[sub[0]!];
    });

    this.registerNamespace('contact', (sub, ctx) => {
      const c = ctx.contact;
      if (!c) return undefined;
      if (sub[0] === 'custom_fields' && sub.length >= 2) {
        return c.custom_fields?.[sub.slice(1).join('.')];
      }
      if (sub[0] === 'email_domain') {
        if (c.email_domain !== undefined) return c.email_domain;
        if (typeof c.email === 'string' && c.email.includes('@')) {
          return c.email.split('@')[1]?.toLowerCase() ?? null;
        }
        return null;
      }
      if (sub[0] === 'is_returning') {
        if (c.is_returning !== undefined) return c.is_returning;
        return typeof c.ticket_count === 'number' ? c.ticket_count > 1 : false;
      }
      return (c as Record<string, unknown>)[sub[0]!];
    });

    this.registerNamespace('time', (sub, ctx) => {
      const tm = ctx.time;
      if (!tm) return undefined;
      return (tm as Record<string, unknown>)[sub[0]!];
    });

    this.registerNamespace('event', (sub, ctx) => {
      const ev = ctx.event;
      if (!ev) return undefined;
      return (ev as Record<string, unknown>)[sub[0]!];
    });
  }
}

function normalizeComparable(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.toLowerCase();
  }
  return value;
}

function scalarEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'string' && typeof b === 'string') {
    return a.toLowerCase() === b.toLowerCase();
  }
  return false;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function evaluateOperator(
  operator: ConditionItemDto['operator'],
  actual: unknown,
  expected: unknown,
): boolean {
  switch (operator) {
    case 'exists':
      return actual !== undefined && actual !== null && actual !== '';
    case 'is_true':
      return actual === true;
    case 'is_false':
      return actual === false;
    case 'eq':
      if (Array.isArray(actual)) {
        return actual.some((el) => scalarEquals(el, expected));
      }
      return scalarEquals(actual, expected);
    case 'neq':
      if (Array.isArray(actual)) {
        return !actual.some((el) => scalarEquals(el, expected));
      }
      return !scalarEquals(actual, expected);
    case 'in': {
      if (!Array.isArray(expected)) return false;
      const expectedSet = expected.map(normalizeComparable);
      if (Array.isArray(actual)) {
        return actual.some((el) => expectedSet.includes(normalizeComparable(el)));
      }
      return expectedSet.includes(normalizeComparable(actual));
    }
    case 'not_in': {
      if (!Array.isArray(expected)) return true;
      const expectedSet = expected.map(normalizeComparable);
      if (Array.isArray(actual)) {
        return !actual.some((el) => expectedSet.includes(normalizeComparable(el)));
      }
      return !expectedSet.includes(normalizeComparable(actual));
    }
    case 'contains': {
      if (Array.isArray(actual)) {
        return actual.some((el) => scalarEquals(el, expected));
      }
      if (typeof actual === 'string' && typeof expected === 'string') {
        return actual.toLowerCase().includes(expected.toLowerCase());
      }
      return false;
    }
    case 'not_contains': {
      if (Array.isArray(actual)) {
        return !actual.some((el) => scalarEquals(el, expected));
      }
      if (typeof actual === 'string' && typeof expected === 'string') {
        return !actual.toLowerCase().includes(expected.toLowerCase());
      }
      return true;
    }
    case 'starts_with':
      return (
        typeof actual === 'string' &&
        typeof expected === 'string' &&
        actual.toLowerCase().startsWith(expected.toLowerCase())
      );
    case 'ends_with':
      return (
        typeof actual === 'string' &&
        typeof expected === 'string' &&
        actual.toLowerCase().endsWith(expected.toLowerCase())
      );
    case 'matches':
      if (typeof actual !== 'string' || typeof expected !== 'string') {
        return false;
      }
      try {
        return testSafeRegex(expected, actual, 'i');
      } catch {
        return false;
      }
    case 'gt': {
      const a = toFiniteNumber(actual);
      const b = toFiniteNumber(expected);
      return a !== null && b !== null && a > b;
    }
    case 'gte': {
      const a = toFiniteNumber(actual);
      const b = toFiniteNumber(expected);
      return a !== null && b !== null && a >= b;
    }
    case 'lt': {
      const a = toFiniteNumber(actual);
      const b = toFiniteNumber(expected);
      return a !== null && b !== null && a < b;
    }
    case 'lte': {
      const a = toFiniteNumber(actual);
      const b = toFiniteNumber(expected);
      return a !== null && b !== null && a <= b;
    }
  }
}

export function validateConditionGroupRegexes(
  group: ConditionGroupDto,
): Array<{ field: string; issue: string }> {
  const issues: Array<{ field: string; issue: string }> = [];
  group.items.forEach((item, index) => {
    if (item.operator !== 'matches') return;
    if (typeof item.value !== 'string') {
      issues.push({
        field: `conditions.items.${index}.value`,
        issue: 'matches operator requires a string regex pattern',
      });
      return;
    }
    const check = isSafeRegexPattern(item.value);
    if (!check.safe) {
      issues.push({
        field: `conditions.items.${index}.value`,
        issue: check.reason,
      });
    }
  });
  return issues;
}

export const defaultConditionEvaluator = new ConditionEvaluatorRegistry();
