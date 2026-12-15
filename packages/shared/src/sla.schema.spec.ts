import { createSlaPolicyRequestSchema } from './sla.schema';

describe('sla.schema (S2.6)', () => {
  it('validates SLA policy targets and rejects resolution < first_response', () => {
    const ok = createSlaPolicyRequestSchema.safeParse({
      name: 'Standard SLA',
      is_default: true,
      targets: {
        low: { first_response_minutes: 120, resolution_minutes: 1440 },
        normal: { first_response_minutes: 60, resolution_minutes: 480 },
        high: { first_response_minutes: 30, resolution_minutes: 240 },
        urgent: { first_response_minutes: 15, resolution_minutes: 120 },
      },
    });
    expect(ok.success).toBe(true);

    const invalid = createSlaPolicyRequestSchema.safeParse({
      name: 'Broken SLA',
      targets: {
        low: { first_response_minutes: 120, resolution_minutes: 60 },
        normal: { first_response_minutes: 60, resolution_minutes: 480 },
        high: { first_response_minutes: 30, resolution_minutes: 240 },
        urgent: { first_response_minutes: 15, resolution_minutes: 120 },
      },
    });
    expect(invalid.success).toBe(false);
  });
});
