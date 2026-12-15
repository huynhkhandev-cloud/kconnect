import { isOpenAt, type BusinessHoursScheduleSnapshot } from './business-hours.util';

describe('FR-SET-004 / T1.12.2 isOpenAt pure business-hours evaluator', () => {
  const vnSchedule: BusinessHoursScheduleSnapshot = {
    timeZone: 'Asia/Ho_Chi_Minh',
    weeklySchedule: [
      {
        day: 1, // Monday
        intervals: [
          { start: '08:30', end: '12:00' },
          { start: '13:30', end: '18:00' },
        ],
      },
      {
        day: 5, // Friday late shift up to midnight
        intervals: [{ start: '09:00', end: '24:00' }],
      },
      {
        day: 6, // Saturday early shift from midnight
        intervals: [{ start: '00:00', end: '02:00' }],
      },
    ],
    holidays: [{ date: '2026-09-02', name: 'National Day' }],
  };

  it('evaluates Asia/Ho_Chi_Minh (+07:00) boundaries inclusively on start and exclusively on end', () => {
    // Mon 2026-06-15 08:29 +07:00 = 01:29 UTC -> closed
    expect(isOpenAt(new Date('2026-06-15T01:29:00.000Z'), vnSchedule)).toBe(false);
    // Mon 2026-06-15 08:30 +07:00 = 01:30 UTC -> open
    expect(isOpenAt(new Date('2026-06-15T01:30:00.000Z'), vnSchedule)).toBe(true);
    // Mon 2026-06-15 12:00 +07:00 = 05:00 UTC (lunch break) -> closed
    expect(isOpenAt(new Date('2026-06-15T05:00:00.000Z'), vnSchedule)).toBe(false);
    // Mon 2026-06-15 13:30 +07:00 = 06:30 UTC -> open
    expect(isOpenAt(new Date('2026-06-15T06:30:00.000Z'), vnSchedule)).toBe(true);
    // Mon 2026-06-15 18:00 +07:00 = 11:00 UTC -> closed
    expect(isOpenAt(new Date('2026-06-15T11:00:00.000Z'), vnSchedule)).toBe(false);
  });

  it('handles midnight transitions (23:59 -> 00:00) and holidays accurately', () => {
    // Fri 2026-06-19 23:59 +07:00 = 16:59 UTC -> open (Fri 09:00-24:00)
    expect(isOpenAt(new Date('2026-06-19T16:59:00.000Z'), vnSchedule)).toBe(true);
    // Sat 2026-06-20 00:00 +07:00 = 17:00 UTC -> open (Sat 00:00-02:00)
    expect(isOpenAt(new Date('2026-06-19T17:00:00.000Z'), vnSchedule)).toBe(true);
    // Sat 2026-06-20 02:00 +07:00 = 19:00 UTC -> closed
    expect(isOpenAt(new Date('2026-06-19T19:00:00.000Z'), vnSchedule)).toBe(false);

    // Holiday: Wed 2026-09-02 (even if Wed were open)
    const withWed: BusinessHoursScheduleSnapshot = {
      ...vnSchedule,
      weeklySchedule: [
        ...vnSchedule.weeklySchedule,
        { day: 3, intervals: [{ start: '00:00', end: '24:00' }] },
      ],
    };
    expect(isOpenAt(new Date('2026-09-02T03:00:00.000Z'), withWed)).toBe(false);
  });

  it('handles DST time zones (America/New_York) accurately', () => {
    const nySchedule: BusinessHoursScheduleSnapshot = {
      timeZone: 'America/New_York',
      weeklySchedule: [{ day: 1, intervals: [{ start: '09:00', end: '17:00' }] }],
      holidays: [],
    };
    // Winter (EST = UTC-5): Mon 2026-01-12 09:00 EST = 14:00 UTC
    expect(isOpenAt(new Date('2026-01-12T13:59:00.000Z'), nySchedule)).toBe(false);
    expect(isOpenAt(new Date('2026-01-12T14:00:00.000Z'), nySchedule)).toBe(true);
    // Summer (EDT = UTC-4): Mon 2026-07-13 09:00 EDT = 13:00 UTC
    expect(isOpenAt(new Date('2026-07-13T12:59:00.000Z'), nySchedule)).toBe(false);
    expect(isOpenAt(new Date('2026-07-13T13:00:00.000Z'), nySchedule)).toBe(true);
  });
});
