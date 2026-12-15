import {
  timeToMinutes,
  type BusinessHoursDaySchedule,
  type BusinessHoursHoliday,
} from '@kconnect/shared';

export interface BusinessHoursScheduleSnapshot {
  timeZone: string;
  weeklySchedule: readonly BusinessHoursDaySchedule[];
  holidays: readonly BusinessHoursHoliday[];
}

const WEEKDAY_MAP: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/**
 * Pure business-hours evaluator (FR-SET-004, T1.12.2).
 * Evaluates whether `date` falls within any configured interval in `timeZone`,
 * respecting holidays, day-of-week boundaries, midnight (`00:00` / `24:00`), and DST transitions.
 */
export function isOpenAt(
  date: Date,
  schedule: BusinessHoursScheduleSnapshot,
  overrideTimeZone?: string,
): boolean {
  const timeZone = overrideTimeZone ?? schedule.timeZone;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(date);
  let year = '';
  let month = '';
  let dayOfMonth = '';
  let weekdayStr = '';
  let hourStr = '';
  let minuteStr = '';

  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = part.value;
        break;
      case 'month':
        month = part.value;
        break;
      case 'day':
        dayOfMonth = part.value;
        break;
      case 'weekday':
        weekdayStr = part.value;
        break;
      case 'hour':
        hourStr = part.value;
        break;
      case 'minute':
        minuteStr = part.value;
        break;
    }
  }

  const localDateStr = `${year}-${month}-${dayOfMonth}`;
  if (schedule.holidays.some((h) => h.date === localDateStr)) {
    return false;
  }

  const dayOfWeek = WEEKDAY_MAP[weekdayStr];
  if (dayOfWeek === undefined) {
    return false;
  }

  const daySchedule = schedule.weeklySchedule.find((d) => d.day === dayOfWeek);
  if (!daySchedule || daySchedule.intervals.length === 0) {
    return false;
  }

  // Some ICU builds emit '24' for 00:xx with h23; normalize 24 -> 0
  const hour = Number(hourStr) === 24 ? 0 : Number(hourStr);
  const minute = Number(minuteStr);
  const currentMinutes = hour * 60 + minute;

  return daySchedule.intervals.some((interval) => {
    const startMin = timeToMinutes(interval.start);
    const endMin = timeToMinutes(interval.end);
    return currentMinutes >= startMin && currentMinutes < endMin;
  });
}
