import {
  createCategoryRequestSchema,
  createCustomFieldRequestSchema,
  createTagRequestSchema,
  slugifyLabel,
  validateCustomFieldValues,
  type CustomFieldValidationSpec,
} from './classification.schema';

describe('classification.schema (S2.1)', () => {
  it('slugifies Vietnamese and ASCII labels cleanly', () => {
    expect(slugifyLabel('Thanh toán & Hóa đơn')).toBe('thanh-toan-hoa-don');
    expect(slugifyLabel('  Billing / Refund  ')).toBe('billing-refund');
  });

  it('validates category, tag, and custom field schemas strictly', () => {
    expect(createCategoryRequestSchema.safeParse({ name: 'Billing' }).success).toBe(true);
    expect(createTagRequestSchema.safeParse({ name: 'VIP', color: '#ff00aa' }).success).toBe(true);
    expect(createTagRequestSchema.safeParse({ name: 'VIP', color: 'red' }).success).toBe(false);

    expect(
      createCustomFieldRequestSchema.safeParse({
        entity: 'ticket',
        key: 'order_number',
        label: 'Order Number',
        type: 'text',
        is_required_on_resolve: true,
      }).success,
    ).toBe(true);

    // Invalid key regex (uppercase, starts with digit, dots, $)
    expect(
      createCustomFieldRequestSchema.safeParse({
        entity: 'ticket',
        key: 'OrderNumber',
        label: 'Order',
        type: 'text',
      }).success,
    ).toBe(false);

    expect(
      createCustomFieldRequestSchema.safeParse({
        entity: 'ticket',
        key: '1bad_key',
        label: 'Bad',
        type: 'text',
      }).success,
    ).toBe(false);

    // Select without options must fail
    expect(
      createCustomFieldRequestSchema.safeParse({
        entity: 'ticket',
        key: 'plan_tier',
        label: 'Plan',
        type: 'select',
        options: [],
      }).success,
    ).toBe(false);

    // Contact cannot use is_required_on_resolve
    expect(
      createCustomFieldRequestSchema.safeParse({
        entity: 'contact',
        key: 'company_size',
        label: 'Company Size',
        type: 'number',
        is_required_on_resolve: true,
      }).success,
    ).toBe(false);
  });

  it('validates custom field types, preserves opaque keys, and enforces required-on-resolve', () => {
    const defs: CustomFieldValidationSpec[] = [
      {
        key: 'order_number',
        label: 'Order Number',
        type: 'text',
        options: [],
        isRequired: false,
        isRequiredOnResolve: true,
        isActive: true,
      },
      {
        key: 'plan',
        label: 'Plan',
        type: 'select',
        options: ['free', 'pro', 'enterprise'],
        isRequired: true,
        isRequiredOnResolve: false,
        isActive: true,
      },
      {
        key: 'seats',
        label: 'Seats',
        type: 'number',
        options: [],
        isRequired: false,
        isRequiredOnResolve: false,
        isActive: true,
      },
      {
        key: 'features',
        label: 'Features',
        type: 'multi_select',
        options: ['sso', 'audit', 'sla'],
        isRequired: false,
        isRequiredOnResolve: false,
        isActive: true,
      },
      {
        key: 'renewal_date',
        label: 'Renewal Date',
        type: 'date',
        options: [],
        isRequired: false,
        isRequiredOnResolve: false,
        isActive: true,
      },
      {
        key: 'is_vip',
        label: 'VIP',
        type: 'boolean',
        options: [],
        isRequired: false,
        isRequiredOnResolve: false,
        isActive: true,
      },
    ];

    // Create succeeds with required `plan`, preserves opaque key `RawCustomKey`
    const ok = validateCustomFieldValues(
      defs,
      {
        plan: 'pro',
        seats: 25,
        features: ['sso', 'sla'],
        renewal_date: '2026-12-31',
        is_vip: true,
        RawCustomKey: 'kept-as-is',
      },
      { mode: 'create' },
    );
    expect(ok.valid).toBe(true);
    if (ok.valid) {
      expect(ok.sanitized.RawCustomKey).toBe('kept-as-is');
    }

    // Resolve fails if required-on-resolve `order_number` is missing
    const missingResolve = validateCustomFieldValues(defs, { plan: 'pro' }, { mode: 'resolve' });
    expect(missingResolve.valid).toBe(false);
    if (!missingResolve.valid) {
      expect(missingResolve.issues[0]?.field).toBe('custom_fields.order_number');
    }

    // Wrong types fail
    const badTypes = validateCustomFieldValues(
      defs,
      {
        plan: 'invalid_tier',
        seats: 'not-a-number',
        features: ['unknown'],
        renewal_date: 'not-a-date',
        is_vip: 'yes',
      },
      { mode: 'update' },
    );
    expect(badTypes.valid).toBe(false);
    if (!badTypes.valid) {
      expect(badTypes.issues.length).toBe(5);
    }
  });
});
