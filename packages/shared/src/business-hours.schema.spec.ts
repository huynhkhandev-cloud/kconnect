import { createBusinessHoursRequestSchema } from './business-hours.schema';

describe('FR-SET-004 / T1.12.1 business hours schema validation', () => {
  it('accepts valid schedules with multiple non-overlapping intervals and holidays', () => {
    const parsed = createBusinessHoursRequestSchema.parse({
      name: 'Vietnam Business Hours',
      time_zone: 'Asia/Ho_Chi_Minh',
      weekly_schedule: [
        {
          day: 1,
          intervals: [
            { start: '08:30', end: '12:00' },
            { start: '13:30', end: '18:00' },
          ],
        },
        {
          day: 6,
          intervals: [{ start: '09:00', end: '24:00' }],
        },
      ],
      holidays: [{ date: '2026-01-01', name: 'New Year' }],
      is_default: true,
    });
    expect(parsed.time_zone).toBe('Asia/Ho_Chi_Minh');
    expect(parsed.weekly_schedule).toHaveLength(2);
  });

  it('rejects overlapping intervals, reversed intervals, duplicate days, and invalid time zones', () => {
    // Overlapping intervals
    expect(
      createBusinessHoursRequestSchema.safeParse({
        name: 'Overlap',
        time_zone: 'UTC',
        weekly_schedule: [
          {
            day: 1,
            intervals: [
              { start: '09:00', end: '13:00' },
              { start: '12:30', end: '17:00' },
            ],
          },
        ],
      }).success,
    ).toBe(false);

    // Reversed start/end
    expect(
      createBusinessHoursRequestSchema.safeParse({
        name: 'Reversed',
        time_zone: 'UTC',
        weekly_schedule: [{ day: 1, intervals: [{ start: '17:00', end: '09:00' }] }],
      }).success,
    ).toBe(false);

    // Duplicate day
    expect(
      createBusinessHoursRequestSchema.safeParse({
        name: 'Dup Day',
        time_zone: 'UTC',
        weekly_schedule: [
          { day: 1, intervals: [{ start: '09:00', end: '12:00' }] },
          { day: 1, intervals: [{ start: '13:00', end: '17:00' }] },
        ],
      }).success,
    ).toBe(false);

    // Invalid time zone
    expect(
      createBusinessHoursRequestSchema.safeParse({
        name: 'Bad TZ',
        time_zone: 'Mars/Olympus_Mons',
        weekly_schedule: [],
      }).success,
    ).toBe(false);
  });
});
