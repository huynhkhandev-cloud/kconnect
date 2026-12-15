import type { BusinessHoursScheduleSnapshot } from '../../settings';
import { addBusinessMinutes, computeSlaAtRiskAt, computeSlaDueAt } from './sla-clock.util';

const VN_MON_FRI_08_18: BusinessHoursScheduleSnapshot = {
  timeZone: 'Asia/Ho_Chi_Minh', // UTC+7, no DST
  weeklySchedule: [
    { day: 1, intervals: [{ start: '08:00', end: '18:00' }] },
    { day: 2, intervals: [{ start: '08:00', end: '18:00' }] },
    { day: 3, intervals: [{ start: '08:00', end: '18:00' }] },
    { day: 4, intervals: [{ start: '08:00', end: '18:00' }] },
    { day: 5, intervals: [{ start: '08:00', end: '18:00' }] },
  ],
  holidays: [],
};

describe('S2.5 SLA Clock pure library (T2.5.2 & T-SLA-01)', () => {
  it('T-SLA-01: Friday 17:50 + 30 min (08:00–18:00 Mon–Fri VN) -> Monday 08:20', () => {
    // 2026-12-18 is Friday; 17:50 ICT = 10:50 UTC
    const start = new Date('2026-12-18T10:50:00.000Z');
    const due = addBusinessMinutes(start, 30, VN_MON_FRI_08_18);
    // Monday 2026-12-21 08:20 ICT = 01:20 UTC
    expect(due.toISOString()).toBe('2026-12-21T01:20:00.000Z');
  });

  it('skips holidays cleanly (Monday holiday pushes due date to Tuesday 08:20)', () => {
    const withHoliday: BusinessHoursScheduleSnapshot = {
      ...VN_MON_FRI_08_18,
      holidays: [{ date: '2026-12-21', name: 'Company Day' }],
    };
    const start = new Date('2026-12-18T10:50:00.000Z');
    const due = addBusinessMinutes(start, 30, withHoliday);
    // Tuesday 2026-12-22 08:20 ICT = 01:20 UTC
    expect(due.toISOString()).toBe('2026-12-22T01:20:00.000Z');
  });

  it('handles crossing a night and landing exactly at closing time', () => {
    // Tue 2026-12-15 17:30 ICT (10:30 UTC) + 30 min -> exactly 18:00 ICT (11:00 UTC) same day!
    const exactClose = addBusinessMinutes(
      new Date('2026-12-15T10:30:00.000Z'),
      30,
      VN_MON_FRI_08_18,
    );
    expect(exactClose.toISOString()).toBe('2026-12-15T11:00:00.000Z');

    // Tue 17:45 ICT (10:45 UTC) + 30 min -> Wed 2026-12-16 08:15 ICT (01:15 UTC)
    const overnight = addBusinessMinutes(
      new Date('2026-12-15T10:45:00.000Z'),
      30,
      VN_MON_FRI_08_18,
    );
    expect(overnight.toISOString()).toBe('2026-12-16T01:15:00.000Z');
  });

  it('ignores zero-length intervals and supports split daily shifts (lunch break)', () => {
    const splitSchedule: BusinessHoursScheduleSnapshot = {
      timeZone: 'Asia/Ho_Chi_Minh',
      weeklySchedule: [
        {
          day: 2,
          intervals: [
            { start: '08:00', end: '12:00' },
            { start: '12:00', end: '12:00' }, // zero-length ignored
            { start: '13:30', end: '17:30' },
          ],
        },
      ],
      holidays: [],
    };
    // Tue 11:45 ICT (04:45 UTC) + 30 min -> 15 min before noon + 15 min after 13:30 = 13:45 ICT (06:45 UTC)
    const due = addBusinessMinutes(new Date('2026-12-15T04:45:00.000Z'), 30, splitSchedule);
    expect(due.toISOString()).toBe('2026-12-15T06:45:00.000Z');
  });

  it('handles DST spring-forward and fall-back transitions accurately (America/New_York)', () => {
    const nySchedule: BusinessHoursScheduleSnapshot = {
      timeZone: 'America/New_York',
      weeklySchedule: [
        { day: 0, intervals: [{ start: '00:00', end: '23:59' }] },
        { day: 1, intervals: [{ start: '09:00', end: '17:00' }] },
        { day: 5, intervals: [{ start: '09:00', end: '17:00' }] },
      ],
      holidays: [],
    };
    // Spring forward on Sunday 2026-03-08 (EST UTC-5 -> EDT UTC-4)
    // Fri 2026-03-06 16:45 EST (21:45 UTC) + 30 min -> Mon 2026-03-09 09:15 EDT (13:15 UTC!)
    const nyMonFri: BusinessHoursScheduleSnapshot = {
      ...nySchedule,
      weeklySchedule: [
        { day: 1, intervals: [{ start: '09:00', end: '17:00' }] },
        { day: 5, intervals: [{ start: '09:00', end: '17:00' }] },
      ],
    };
    const springDue = addBusinessMinutes(new Date('2026-03-06T21:45:00.000Z'), 30, nyMonFri);
    expect(springDue.toISOString()).toBe('2026-03-09T13:15:00.000Z');

    // Fall back on Sunday 2026-11-01 (EDT UTC-4 -> EST UTC-5)
    // Fri 2026-10-30 16:45 EDT (20:45 UTC) + 30 min -> Mon 2026-11-02 09:15 EST (14:15 UTC!)
    const fallDue = addBusinessMinutes(new Date('2026-10-30T20:45:00.000Z'), 30, nyMonFri);
    expect(fallDue.toISOString()).toBe('2026-11-02T14:15:00.000Z');
  });

  it('computes 24/7 mode, paused time shift, and at-risk instants accurately', () => {
    const start = new Date('2026-12-15T08:00:00.000Z');
    const due247 = computeSlaDueAt(start, 60, {
      businessHoursOnly: false,
      pausedTotalMs: 2 * 60 * 60_000, // 2h paused
    });
    expect(due247.toISOString()).toBe('2026-12-15T11:00:00.000Z');

    const atRisk247 = computeSlaAtRiskAt(start, 100, 80, { businessHoursOnly: false });
    expect(atRisk247.toISOString()).toBe('2026-12-15T09:20:00.000Z');
  });
});
