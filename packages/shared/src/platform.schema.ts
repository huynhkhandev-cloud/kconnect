import { z } from 'zod';
import { platformRoleSchema } from './enums.constants';

const count = z.number().int().nonnegative();
const balance = z.strictObject({ count, amount: count });
export const platformSummarySchema = z.strictObject({
  generated_at: z.iso.datetime(),
  environment: z.string(),
  platform_role: platformRoleSchema,
  total_workspaces: count,
  by_plan: z.record(z.string(), count),
  by_status: z.record(z.string(), count),
  signups_7d: count,
  signups_30d: count,
  free_signups: count,
  converted: count,
  conversion_rate: z.number().min(0).max(1),
  mrr: count,
  arr: count,
  churn_month: count,
  overdue: balance,
  unmatched: balance,
  quota_exhaustions: count,
  top_usage: z.array(
    z.strictObject({
      workspace_id: z.string(),
      slug: z.string(),
      bucket_key: z.string(),
      used: count,
      granted: count,
    }),
  ),
  jobs: z.strictObject({ running: count, pending: count, failed: count }),
  api_error_rate: z.number().min(0).max(1),
});
export type PlatformSummary = z.infer<typeof platformSummarySchema>;

export const platformLocationsSchema = z.array(
  z.strictObject({
    resource: z.enum(['invoice', 'payment', 'contact', 'ticket', 'channel']),
    resource_id: z.string(),
    workspace_id: z.string(),
    status: z.string(),
  }),
);
export type PlatformLocation = z.infer<typeof platformLocationsSchema>[number];
