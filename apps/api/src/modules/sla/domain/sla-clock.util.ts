import type { BusinessHoursScheduleSnapshot } from '../../settings';

interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  weekday: number; // 0=Sun..6=Sat
  hour: number;
  minute: number;
  second: number;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  const existing = FORMATTER_CACHE.get(timeZone);
  if (existing) return existing;
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  FORMATTER_CACHE.set(timeZone, fmt);
  return fmt;
}

function getLocalParts(utcDate: Date, timeZone: string): LocalDateParts {
  const parts = getFormatter(timeZone).formatToParts(utcDate);
  const val = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? '0';
  return {
    year: Number(val('year')),
    month: Number(val('month')),
    day: Number(val('day')),
    weekday: WEEKDAY_MAP[val('weekday')] ?? 0,
    hour: Number(val('hour')) % 24,
    minute: Number(val('minute')),
    second: Number(val('second')),
  };
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Converts a local wall-clock timestamp in `timeZone` into an exact UTC timestamp (ms),
 * iteratively converging to stay exact across DST spring-forward and fall-back transitions.
 */
export function localWallTimeToUtcMs(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
  ms = 0,
): number {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  let guess = targetAsUtc;

  for (let i = 0; i < 3; i++) {
    const local = getLocalParts(new Date(guess), timeZone);
    const localAsUtc = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
      ms,
    );
    const diff = targetAsUtc - localAsUtc;
    if (diff === 0) break;
    guess += diff;
  }

  return guess;
}

function parseHm(value: string): { hour: number; minute: number } {
  const [hStr, mStr] = value.split(':');
  return { hour: Number(hStr ?? '0'), minute: Number(mStr ?? '0') };
}

function nextCalendarDay(
  year: number,
  month: number,
  day: number,
): {
  year: number;
  month: number;
  day: number;
} {
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return {
    year: next.getUTCFullYear(),
    month: next.getUTCMonth() + 1,
    day: next.getUTCDate(),
  };
}

/**
 * Pure SLA business-hours clock (docs/08-routing-sla-automation.md §5, T2.5.2):
 * Adds `targetMinutes` of working time respecting `schedule.weeklySchedule`, `schedule.holidays`,
 * and `schedule.timeZone` (including DST transitions, nights, weekends, and zero-length intervals).
 */
export function addBusinessMinutes(
  start: Date,
  targetMinutes: number,
  schedule: BusinessHoursScheduleSnapshot,
): Date {
  const safeMinutes = Math.max(0, targetMinutes);
  if (safeMinutes === 0) {
    return new Date(start.getTime());
  }

  const holidaySet = new Set(schedule.holidays.map((h) => h.date));
  const scheduleByDay = new Map<number, Array<{ start: string; end: string }>>();
  let hasAnyValidInterval = false;

  for (const dayEntry of schedule.weeklySchedule) {
    const validIntervals = dayEntry.intervals
      .filter((iv) => {
        const s = parseHm(iv.start);
        const e = parseHm(iv.end);
        return e.hour * 60 + e.minute > s.hour * 60 + s.minute;
      })
      .sort((a, b) => a.start.localeCompare(b.start));
    if (validIntervals.length > 0) {
      hasAnyValidInterval = true;
      scheduleByDay.set(dayEntry.day, validIntervals);
    }
  }

  // Defensive fallback if an admin saves a schedule with zero working intervals
  if (!hasAnyValidInterval) {
    return new Date(start.getTime() + safeMinutes * 60_000);
  }

  let remainingMs = Math.round(safeMinutes * 60_000);
  let cursorUtcMs = start.getTime();
  const initialLocal = getLocalParts(new Date(cursorUtcMs), schedule.timeZone);
  let curYear = initialLocal.year;
  let curMonth = initialLocal.month;
  let curDay = initialLocal.day;

  const MAX_DAYS_SCAN = 400;
  for (let dayStep = 0; dayStep < MAX_DAYS_SCAN; dayStep++) {
    const ymd = formatYmd(curYear, curMonth, curDay);
    const dayStartUtcMs = localWallTimeToUtcMs(
      schedule.timeZone,
      curYear,
      curMonth,
      curDay,
      0,
      0,
      0,
      0,
    );
    const dayLocal = getLocalParts(new Date(dayStartUtcMs), schedule.timeZone);
    const intervals = holidaySet.has(ymd) ? [] : (scheduleByDay.get(dayLocal.weekday) ?? []);

    for (const iv of intervals) {
      const s = parseHm(iv.start);
      const e = parseHm(iv.end);
      const ivStartUtc = localWallTimeToUtcMs(
        schedule.timeZone,
        curYear,
        curMonth,
        curDay,
        s.hour,
        s.minute,
      );
      const ivEndUtc = localWallTimeToUtcMs(
        schedule.timeZone,
        curYear,
        curMonth,
        curDay,
        e.hour,
        e.minute,
      );

      if (ivEndUtc <= ivStartUtc) {
        continue;
      }

      const effectiveStart = Math.max(cursorUtcMs, ivStartUtc);
      if (effectiveStart >= ivEndUtc) {
        continue;
      }

      const availableMs = ivEndUtc - effectiveStart;
      if (remainingMs <= availableMs) {
        return new Date(effectiveStart + remainingMs);
      }

      remainingMs -= availableMs;
      cursorUtcMs = ivEndUtc;
    }

    const nextDay = nextCalendarDay(curYear, curMonth, curDay);
    curYear = nextDay.year;
    curMonth = nextDay.month;
    curDay = nextDay.day;
    cursorUtcMs = Math.max(
      cursorUtcMs,
      localWallTimeToUtcMs(schedule.timeZone, curYear, curMonth, curDay, 0, 0, 0, 0),
    );
  }

  return new Date(cursorUtcMs + remainingMs);
}

export interface ComputeSlaDueOptions {
  businessHoursOnly: boolean;
  schedule?: BusinessHoursScheduleSnapshot | null;
  pausedTotalMs?: number;
}

export function computeSlaDueAt(
  start: Date,
  targetMinutes: number,
  options: ComputeSlaDueOptions,
): Date {
  const pausedMs = Math.max(0, options.pausedTotalMs ?? 0);
  if (!options.businessHoursOnly || !options.schedule) {
    return new Date(start.getTime() + targetMinutes * 60_000 + pausedMs);
  }
  const baseDue = addBusinessMinutes(start, targetMinutes, options.schedule);
  if (pausedMs === 0) {
    return baseDue;
  }
  // Shift by paused duration in business minutes (or wall ms if fractional)
  const pausedMinutes = pausedMs / 60_000;
  return addBusinessMinutes(baseDue, pausedMinutes, options.schedule);
}

export function computeSlaAtRiskAt(
  start: Date,
  targetMinutes: number,
  atRiskThresholdPercent: number,
  options: ComputeSlaDueOptions,
): Date {
  const clampedPercent = Math.min(99, Math.max(1, atRiskThresholdPercent));
  const atRiskMinutes = (targetMinutes * clampedPercent) / 100;
  return computeSlaDueAt(start, atRiskMinutes, options);
}
