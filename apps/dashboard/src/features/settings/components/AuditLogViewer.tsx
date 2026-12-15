'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { Badge, EmptyState, ErrorBanner, Input, Skeleton } from '@/components/ui';
import { Can } from '@/features/auth/components/Can';
import { listAuditLogs } from '../api/settings.api';

export function AuditLogViewer() {
  const [actionFilter, setActionFilter] = useState('');
  const [entityFilter, setEntityFilter] = useState('');

  const {
    data: logs = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ['audit-logs', actionFilter, entityFilter],
    queryFn: () =>
      listAuditLogs({
        action: actionFilter || undefined,
        entity_type: entityFilter || undefined,
        limit: 50,
      }),
  });

  return (
    <Can
      permission="audit:read"
      fallback={<ErrorBanner message="Only administrators can inspect audit logs." />}
    >
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-[var(--color-ink)]">Audit Log</h1>
            <p className="text-sm text-[var(--color-ink-muted)]">
              Immutable security and configuration trail across accounts, teams, and channels.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Input
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              placeholder="Action (e.g. auth.login_success)"
              className="w-56"
            />
            <Input
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              placeholder="Entity (user, channel…)"
              className="w-40"
            />
          </div>
        </div>

        {error ? (
          <ErrorBanner message="Failed to load audit logs" />
        ) : isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : logs.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck className="h-5 w-5" />}
            title="No audit events match"
            description="Adjust your action or entity filters to inspect recorded events."
          />
        ) : (
          <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Timestamp</th>
                  <th className="px-4 py-2.5 font-medium">Action</th>
                  <th className="px-4 py-2.5 font-medium">Entity</th>
                  <th className="px-4 py-2.5 font-medium">Actor</th>
                  <th className="px-4 py-2.5 font-medium">Changes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {logs.map((entry) => (
                  <tr key={entry.id} className="align-top">
                    <td className="px-4 py-2.5 font-mono text-[var(--color-ink-muted)] whitespace-nowrap">
                      {new Date(entry.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone="info">{entry.action}</Badge>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[var(--color-ink)]">
                      {entry.entity_type}
                      {entry.entity_id ? `:${entry.entity_id.slice(-6)}` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--color-ink-secondary)]">
                      {entry.actor_type}
                      {entry.actor_id ? ` (${entry.actor_id.slice(-6)})` : ''}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-[var(--color-ink-secondary)] max-w-md truncate">
                      {JSON.stringify(entry.changes.after ?? entry.changes.before ?? {})}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Can>
  );
}
