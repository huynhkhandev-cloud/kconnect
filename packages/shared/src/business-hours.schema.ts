import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

const TIME_HHMM_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const END_TIME_HHMM_REGEX = /^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/;
const DATE_YYYYMMDD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function timeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  return Number(hStr) * 60 + Number(mStr);
}

export function isValidIanaTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const businessHoursIntervalSchema = z
  .object({
    start: z.string().regex(TIME_HHMM_REGEX, 'Start time must be HH:mm (00:00..23:59)'),
    end: z.string().regex(END_TIME_HHMM_REGEX, 'End time must be HH:mm (00:00..24:00)'),
  })
  .strict()
  .refine((val) => timeToMinutes(val.start) < timeToMinutes(val.end), {
    message: 'Interval start must be strictly before end',
    path: ['end'],
  });

export type BusinessHoursInterval = z.infer<typeof businessHoursIntervalSchema>;

export const businessHoursDayScheduleSchema = z
  .object({
    day: z.number().int().min(0).max(6),
    intervals: z.array(businessHoursIntervalSchema).max(10),
  })
  .strict()
  .superRefine((val, ctx) => {
    const sorted = [...val.intervals].sort(
      (a, b) => timeToMinutes(a.start) - timeToMinutes(b.start),
    );
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (prev && curr && timeToMinutes(curr.start) < timeToMinutes(prev.end)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['intervals'],
          message: `Overlapping intervals on day ${val.day}: ${prev.start}-${prev.end} and ${curr.start}-${curr.end}`,
        });
        return;
      }
    }
  });

export type BusinessHoursDaySchedule = z.infer<typeof businessHoursDayScheduleSchema>;

export const businessHoursHolidaySchema = z
  .object({
    date: z.string().regex(DATE_YYYYMMDD_REGEX, 'Holiday date must be YYYY-MM-DD'),
    name: z.string().trim().min(1).max(100),
  })
  .strict();

export type BusinessHoursHoliday = z.infer<typeof businessHoursHolidaySchema>;

const weeklyScheduleSchema = z
  .array(businessHoursDayScheduleSchema)
  .max(7)
  .superRefine((days, ctx) => {
    const seen = new Set<number>();
    for (const entry of days) {
      if (seen.has(entry.day)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate day ${entry.day} in weekly_schedule`,
        });
        return;
      }
      seen.add(entry.day);
    }
  });

export const createBusinessHoursRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    time_zone: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(isValidIanaTimeZone, 'Invalid IANA time zone'),
    weekly_schedule: weeklyScheduleSchema,
    holidays: z.array(businessHoursHolidaySchema).max(100).default([]),
    is_default: z.boolean().default(false),
  })
  .strict();

export type CreateBusinessHoursRequest = z.infer<typeof createBusinessHoursRequestSchema>;

export const updateBusinessHoursRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    time_zone: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(isValidIanaTimeZone, 'Invalid IANA time zone')
      .optional(),
    weekly_schedule: weeklyScheduleSchema.optional(),
    holidays: z.array(businessHoursHolidaySchema).max(100).optional(),
    is_default: z.boolean().optional(),
  })
  .strict();

export type UpdateBusinessHoursRequest = z.infer<typeof updateBusinessHoursRequestSchema>;

export const businessHoursIdParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export type BusinessHoursIdParam = z.infer<typeof businessHoursIdParamSchema>;

export const businessHoursResponseSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    time_zone: z.string(),
    weekly_schedule: z.array(businessHoursDayScheduleSchema),
    holidays: z.array(businessHoursHolidaySchema),
    is_default: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type BusinessHoursResponse = z.infer<typeof businessHoursResponseSchema>;
