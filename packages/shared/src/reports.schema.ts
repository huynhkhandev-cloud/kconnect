import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';
import { CHANNEL_TYPES, TICKET_PRIORITIES, TICKET_STATUSES } from './enums.constants';

export const REPORT_TYPES = ['overview', 'response_times', 'sla', 'agents', 'csat'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_REPORT_RANGE_MS = 366 * 24 * 60 * 60 * 1000;

const reportDateParamSchema = z
  .string()
  .trim()
  .refine(
    (value) => {
      if (DATE_ONLY_REGEX.test(value)) {
        const parsed = Date.parse(`${value}T00:00:00.000Z`);
        return Number.isFinite(parsed);
      }
      return isoDateTimeSchema.safeParse(value).success;
    },
    { message: 'Expected YYYY-MM-DD or ISO-8601 datetime' },
  );

function parseReportBoundary(value: string, endOfDay: boolean): number {
  if (DATE_ONLY_REGEX.test(value)) {
    return Date.parse(endOfDay ? `${value}T23:59:59.999Z` : `${value}T00:00:00.000Z`);
  }
  return Date.parse(value);
}

const reportQueryBaseSchema = z
  .object({
    from: reportDateParamSchema.optional(),
    to: reportDateParamSchema.optional(),
    team_id: objectIdSchema.optional(),
    channel_id: objectIdSchema.optional(),
  })
  .strict();

function validateReportRange(data: { from?: string; to?: string }, ctx: z.RefinementCtx): void {
  if (!data.from || !data.to) return;
  const fromMs = parseReportBoundary(data.from, false);
  const toMs = parseReportBoundary(data.to, true);
  if (fromMs > toMs) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['from'],
      message: '"from" must be earlier than or equal to "to"',
    });
    return;
  }
  if (toMs - fromMs > MAX_REPORT_RANGE_MS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['to'],
      message: 'Date range must not exceed 366 days',
    });
  }
}

export const reportQuerySchema = reportQueryBaseSchema.superRefine(validateReportRange);
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export const reportExportQuerySchema = reportQueryBaseSchema
  .extend({
    report: z.enum(REPORT_TYPES),
    format: z.enum(['csv']).default('csv'),
  })
  .strict()
  .superRefine(validateReportRange);

export type ReportExportQuery = z.infer<typeof reportExportQuerySchema>;

export const reportRangeSchema = z
  .object({
    from: isoDateTimeSchema,
    to: isoDateTimeSchema,
  })
  .strict();

export const reportOverviewResponseSchema = z
  .object({
    range: reportRangeSchema,
    totals: z
      .object({
        created: z.number().int().min(0),
        resolved: z.number().int().min(0),
        closed: z.number().int().min(0),
        open_backlog: z.number().int().min(0),
      })
      .strict(),
    by_status: z.array(
      z
        .object({
          status: z.enum(TICKET_STATUSES),
          count: z.number().int().min(0),
        })
        .strict(),
    ),
    by_priority: z.array(
      z
        .object({
          priority: z.enum(TICKET_PRIORITIES),
          count: z.number().int().min(0),
        })
        .strict(),
    ),
    by_channel: z.array(
      z
        .object({
          channel_type: z.enum(CHANNEL_TYPES),
          count: z.number().int().min(0),
        })
        .strict(),
    ),
    by_team: z.array(
      z
        .object({
          team_id: objectIdSchema.nullable(),
          team_name: z.string(),
          count: z.number().int().min(0),
        })
        .strict(),
    ),
    per_day: z.array(
      z
        .object({
          date: z.string(),
          created: z.number().int().min(0),
          resolved: z.number().int().min(0),
        })
        .strict(),
    ),
  })
  .strict();

export type ReportOverviewResponse = z.infer<typeof reportOverviewResponseSchema>;

export const responseTimeMetricsSchema = z
  .object({
    sample_count: z.number().int().min(0),
    median_ms: z.number().int().min(0).nullable(),
    p90_ms: z.number().int().min(0).nullable(),
    average_ms: z.number().int().min(0).nullable(),
  })
  .strict();

export const reportResponseTimesResponseSchema = z
  .object({
    range: reportRangeSchema,
    first_response: responseTimeMetricsSchema,
    resolution: responseTimeMetricsSchema,
    per_day: z.array(
      z
        .object({
          date: z.string(),
          sample_count: z.number().int().min(0),
          first_response_median_ms: z.number().int().min(0).nullable(),
          resolution_median_ms: z.number().int().min(0).nullable(),
        })
        .strict(),
    ),
  })
  .strict();

export type ReportResponseTimesResponse = z.infer<typeof reportResponseTimesResponseSchema>;

export const slaBreakdownCountsSchema = z
  .object({
    tracked: z.number().int().min(0),
    met: z.number().int().min(0),
    ok: z.number().int().min(0),
    at_risk: z.number().int().min(0),
    breached: z.number().int().min(0),
    attainment_pct: z.number().min(0).max(100).nullable(),
  })
  .strict();

export const reportSlaResponseSchema = z
  .object({
    range: reportRangeSchema,
    overall: slaBreakdownCountsSchema,
    by_priority: z.array(
      slaBreakdownCountsSchema
        .extend({
          priority: z.enum(TICKET_PRIORITIES),
        })
        .strict(),
    ),
    by_team: z.array(
      slaBreakdownCountsSchema
        .extend({
          team_id: objectIdSchema.nullable(),
          team_name: z.string(),
        })
        .strict(),
    ),
  })
  .strict();

export type ReportSlaResponse = z.infer<typeof reportSlaResponseSchema>;

export const reportAgentStatSchema = z
  .object({
    agent_id: objectIdSchema,
    full_name: z.string(),
    email: z.string(),
    assigned_count: z.number().int().min(0),
    resolved_count: z.number().int().min(0),
    open_count: z.number().int().min(0),
    first_response_median_ms: z.number().int().min(0).nullable(),
    resolution_median_ms: z.number().int().min(0).nullable(),
    csat_average: z.number().min(1).max(5).nullable(),
    csat_count: z.number().int().min(0),
  })
  .strict();

export const reportAgentsResponseSchema = z
  .object({
    range: reportRangeSchema,
    agents: z.array(reportAgentStatSchema),
  })
  .strict();

export type ReportAgentsResponse = z.infer<typeof reportAgentsResponseSchema>;

export const reportCsatResponseSchema = z
  .object({
    range: reportRangeSchema,
    summary: z
      .object({
        total_responses: z.number().int().min(0),
        average_rating: z.number().min(1).max(5).nullable(),
        positive_pct: z.number().min(0).max(100).nullable(),
      })
      .strict(),
    distribution: z.array(
      z
        .object({
          rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
          count: z.number().int().min(0),
          pct: z.number().min(0).max(100),
        })
        .strict(),
    ),
    recent_comments: z.array(
      z
        .object({
          id: objectIdSchema,
          ticket_id: objectIdSchema,
          ticket_code: z.string().nullable(),
          agent_id: objectIdSchema.nullable(),
          agent_name: z.string().nullable(),
          rating: z.number().int().min(1).max(5),
          comment: z.string(),
          submitted_at: isoDateTimeSchema,
        })
        .strict(),
    ),
  })
  .strict();

export type ReportCsatResponse = z.infer<typeof reportCsatResponseSchema>;
