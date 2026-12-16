import { supportPolicyBody } from './support-policy.dto';
import { startSupportBody, extendSupportBody } from './support-sessions.dto';
import {
  createSuccessEnvelopeSchema,
  platformSummarySchema,
  platformLocationsSchema,
} from '@kconnect/shared';
import {
  workspacesQuery,
  ownerBody,
  destructiveBody,
  trialBody,
  changePlanBody,
  grantBody,
  overridesBody,
} from './admin-workspaces.dto';
import {
  featureBody,
  planCreate,
  planUpdate,
  priceBody,
  migrateBody,
  packBody,
} from './admin-catalog.dto';
import { z } from 'zod';
import type { OpenApiRouteDefinition } from '../../../common/http/openapi.util';
import {
  searchQuery,
  subscriptionsQuery,
  dunningBody,
  extendExpiryBody,
  invoicesQuery,
  usersQuery,
  auditQuery,
  txQuery,
  reportQuery,
  manualBody,
  noteBody,
  refundBody,
  settingsBody,
  announcementBody,
  announcementUpdate,
  announcementDelete,
  assignBody,
  creditBody,
  reasonBody,
  roleBody,
  stepUpBody,
} from './platform.dto';

const queries: Record<string, z.ZodObject> = {
  search: searchQuery,
  workspaces: workspacesQuery,
  subscriptions: subscriptionsQuery,
  invoices: invoicesQuery,
  users: usersQuery,
  'audit-logs': auditQuery,
  'audit-logs/export': auditQuery,
  'payment-transactions': txQuery,
  'reconciliation/daily': reportQuery,
};

function queryParameters(path: string) {
  const query = queries[path];
  if (!query) return [];
  const schema = z.toJSONSchema(query, { io: 'input', unrepresentable: 'any' });
  return Object.entries(schema.properties ?? {}).map(([name, field]) => ({
    name,
    in: 'query',
    required: schema.required?.includes(name) ?? false,
    schema: field,
  }));
}

function route(
  path: string,
  summary: string,
  requestBody?: z.ZodType,
  method: OpenApiRouteDefinition['method'] = requestBody ? 'post' : 'get',
): OpenApiRouteDefinition {
  const csv = path.endsWith('/export') && method === 'get';
  const payload =
    path === 'dashboard/summary'
      ? platformSummarySchema
      : path === 'search'
        ? platformLocationsSchema
        : undefined;
  return {
    method,
    path: '/api/v1/admin/' + path,
    tags: ['Platform admin'],
    summary,
    security: [{ bearerAuth: [] }],
    requestBody,
    parameters: [
      ...(method === 'get' ? queryParameters(path) : []),
      ...Array.from(path.matchAll(/\{(\w+)\}/g), ([, name]) => ({
        name: name!,
        in: 'path',
        required: true,
        schema: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
      })),
      ...(requestBody && path !== 'step-up'
        ? [
            {
              name: 'Idempotency-Key',
              in: 'header',
              required: false,
              schema: { type: 'string', maxLength: 128 },
            },
          ]
        : []),
    ],
    responses: {
      200: path.endsWith('/download')
        ? { description: 'ZIP download', schema: z.string(), contentType: 'application/zip' }
        : csv
          ? { description: 'CSV download', schema: z.string(), contentType: 'text/csv' }
          : {
              description: 'Success',
              schema: payload ? createSuccessEnvelopeSchema(payload) : undefined,
            },
      404: { description: 'Unknown resource or non-platform account' },
      400: { description: 'Invalid input' },
      401: { description: 'Authentication required' },
      403: { description: 'Insufficient privileges or missing step-up' },
      409: { description: 'Conflicting operation' },
    },
  };
}

export const platformRoutes = [
  {
    ...route('support-policy', 'Read support access policy as workspace owner'),
    path: '/api/v1/workspaces/current/support-policy',
    tags: ['Workspace'],
  },
  {
    ...route(
      'support-policy',
      'Update support access, revoke or approve a staff member for up to one hour',
      supportPolicyBody,
      'put',
    ),
    path: '/api/v1/workspaces/current/support-policy',
    tags: ['Workspace'],
  },
  route(
    'dashboard/summary',
    'Five-minute platform snapshot. Conversion counts Free signups with paid upgrades. Churn counts distinct cancellations this UTC month.',
  ),
  route('dashboard/summary/export', 'Export the platform snapshot as CSV'),
  route(
    'search',
    'Resolve exact codes, email or public tokens to workspace and resource identifiers. Finance can search billing records only.',
  ),
  route('workspaces', 'Search workspaces by name, slug, id, owner email, status or plan'),
  route(
    'workspaces/{id}/support-sessions',
    'Start a time-limited support session without a refresh token',
    startSupportBody,
  ),
  route(
    'support-sessions/{id}/extend',
    'Reconfirm and replace the current support access token',
    extendSupportBody,
  ),
  route('support-sessions/{id}', 'End support access immediately', reasonBody, 'delete'),
  route('workspaces/{id}', 'Inspect workspace, membership and usage'),
  route(
    'workspaces/{id}/export',
    'Request an asynchronous workspace ZIP for the requesting administrator',
    reasonBody,
  ),
  route('workspaces/{id}/exports/{exportId}', 'Read status of a workspace export'),
  route('workspaces/{id}/exports/{exportId}/download', 'Download a ready ZIP within 24 hours'),
  route(
    'workspaces/{id}/suspend',
    'Suspend a workspace after slug confirmation and notify its owner',
    destructiveBody,
  ),
  route(
    'workspaces/{id}/unsuspend',
    'Restore the previous subscription status and notify the owner',
    reasonBody,
  ),
  route(
    'workspaces/{id}/schedule-deletion',
    'Schedule deletion in 30 days with step-up and slug confirmation',
    destructiveBody,
  ),
  route('workspaces/{id}/cancel-deletion', 'Cancel a pending deletion', reasonBody),
  route(
    'workspaces/{id}/change-owner',
    'Transfer ownership to an active member with step-up',
    ownerBody,
  ),
  route('workspaces/{id}/extend-trial', 'Extend a current trial', trialBody),
  route('workspaces/{id}/change-plan', 'Set a plan directly or issue an invoice', changePlanBody),
  route('workspaces/{id}/grants', 'Grant expiring meter units', grantBody),
  route(
    'workspaces/{id}/overrides',
    'Replace or clear entitlement overrides',
    overridesBody,
    'put',
  ),
  route('subscriptions', 'List subscriptions by status and plan_id'),
  route(
    'subscriptions/{id}/dunning',
    'Pause or resume reminders or request the last reminder again',
    dunningBody,
  ),
  route('invoices', 'List invoices by workspace, status, number, ID or payment code'),
  route('invoices/{id}', 'Read an invoice with payments and masked bank transactions'),
  route(
    'invoices/{id}/extend-expiry',
    'Extend an unpaid invoice and keep its payment code',
    extendExpiryBody,
  ),
  route('invoices/{id}/void', 'Void an unpaid invoice', reasonBody),
  route(
    'invoices/{id}/regenerate-code',
    'Renew the payment code and expiry for an unpaid invoice',
    reasonBody,
  ),
  route('invoices/{id}/mark-paid', 'Settle remaining balance using a manual reference', manualBody),
  route('invoices/{id}/credit-note', 'Issue a credit note to the workspace balance', noteBody),
  route(
    'invoices/{id}/refund',
    'Record an external refund with step-up and issue a credit note',
    refundBody,
  ),
  route('users', 'Search users by q (name, email, id), status, page and limit'),
  route('users/{id}/disable', 'Disable a global identity', reasonBody),
  route('users/{id}/enable', 'Re-enable a disabled identity', reasonBody),
  route('users/{id}/force-logout', 'Revoke all active sessions', reasonBody),
  route('users/{id}/reset-password', 'Send a password reset email', reasonBody),
  route('users/{id}/reset-2fa', 'Clear two-factor credentials with step-up', reasonBody),
  route('audit-logs/export', 'Export filtered platform audit entries in CSV format'),
  route('features', 'List the full feature catalog'),
  route('features', 'Create or update a feature by key', featureBody),
  route('plans', 'List all plans with historical and current prices'),
  route('plans', 'Create a draft plan', planCreate),
  route('plans/{id}', 'Update plan properties and version entitlements', planUpdate, 'put'),
  route('plans/{id}/publish', 'Validate and activate a plan', reasonBody),
  route('plans/{id}/archive', 'Archive a plan', reasonBody),
  route('plans/{id}/prices', 'Replace the active VND price for one interval', priceBody),
  route('plans/{id}/migrate-subscribers', 'Preview or apply subscriber migration', migrateBody),
  route('add-on-packs', 'List active and inactive packs'),
  route('add-on-packs', 'Create a metered pack', packBody),
  route('add-on-packs/{id}', 'Replace a metered pack', packBody, 'put'),
  {
    ...route('notices', 'Current maintenance and announcements for the active workspace'),
    path: '/api/v1/platform/notices',
    tags: ['Workspace'],
  },
  route('platform-settings', 'Read versioned platform settings'),
  route('platform-settings', 'Update selected settings with step-up', settingsBody, 'put'),
  route('announcements', 'List all scheduled announcements'),
  route('announcements', 'Schedule a targeted announcement', announcementBody),
  route('announcements/{id}', 'Replace a scheduled announcement', announcementUpdate, 'put'),
  route('announcements/{id}', 'Remove an announcement', announcementDelete, 'delete'),
  route('step-up', 'Confirm password and TOTP for five minutes', stepUpBody),
  route('users/{id}/platform-role', 'Set or revoke a platform role with step-up', roleBody),
  route(
    'payment-transactions',
    'List masked transfers by status, code, workspace, amount and banking date (UTC+7)',
  ),
  route(
    'payment-transactions/{id}/assign',
    'Assign an unmatched transfer to an invoice',
    assignBody,
  ),
  route(
    'payment-transactions/{id}/credit',
    'Credit an unmatched transfer to a workspace',
    creditBody,
  ),
  route('payment-transactions/{id}/ignore', 'Ignore an unmatched transfer', reasonBody),
  route('reconciliation/daily', 'Reconcile a bank date (YYYY-MM-DD, UTC+7)'),
  route('audit-logs', 'Read platform actions within the authenticated scope'),
];
