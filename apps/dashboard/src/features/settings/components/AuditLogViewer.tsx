'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { SupportAccessPanel, useSupportPolicy } from './SupportAccessPanel';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { Badge, Button, EmptyState, ErrorBanner, Input, Skeleton } from '@/components/ui';
import { Can } from '@/features/auth/components/Can';
import { listAuditLogs } from '../api/settings.api';

const supportActions: Record<string, [string, string]> = {
  'support_sessions.start': ['Bắt đầu hỗ trợ', 'Support started'],
  'support_sessions.end': ['Kết thúc hỗ trợ', 'Support ended'],
  'support_sessions.read': ['Xem dữ liệu', 'Viewed data'],
  'support_sessions.write': ['Yêu cầu chỉnh sửa', 'Write request'],
  'support_sessions.extend': ['Gia hạn hỗ trợ', 'Support extended'],
  'support_sessions.approval_requested': ['Yêu cầu phê duyệt', 'Approval requested'],
};

export function AuditLogViewer() {
  const vi = useLocale() === 'vi';
  const user = useAuthStore((state) => state.user);
  const owner = user?.workspace_role === 'owner';
  const workspaceId = user?.active_workspace_id ?? '';
  const access = useSupportPolicy(workspaceId, owner);
  const canRead = useAuthStore((state) => state.permissions.includes('audit:read'));
  const [actionFilter, setActionFilter] = useState('');
  const [entityFilter, setEntityFilter] = useState('');

  const { data, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useInfiniteQuery({
      queryKey: ['audit-logs', workspaceId, actionFilter, entityFilter],
      enabled: canRead,
      initialPageParam: undefined as string | undefined,
      queryFn: ({ pageParam }) =>
        listAuditLogs({
          action: actionFilter || undefined,
          entity_type: entityFilter || undefined,
          cursor: pageParam,
          limit: 50,
        }),
      getNextPageParam: (page) => (page.length === 50 ? page.at(-1)?.id : undefined),
      refetchInterval: 30000,
    });
  const logs = data?.pages.flat() ?? [];
  const supportOnly = entityFilter === 'support_session';

  return (
    <Can
      permission="audit:read"
      fallback={<ErrorBanner message="Only administrators can inspect audit logs." />}
    >
      <div className="mx-auto min-w-0 max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-[var(--color-ink)]">
              {vi ? 'Nhật ký hoạt động' : 'Audit Log'}
            </h1>
            <p className="text-sm text-[var(--color-ink-muted)]">
              {vi
                ? 'Lịch sử truy cập và thay đổi cấu hình của workspace.'
                : 'Workspace access and configuration history.'}
            </p>
          </div>
          <div className="grid w-full items-center gap-2 sm:grid-cols-[auto_1fr_1fr] xl:w-auto">
            <Button
              variant={supportOnly ? 'primary' : 'secondary'}
              size="sm"
              aria-pressed={supportOnly}
              onClick={() => {
                setActionFilter('');
                setEntityFilter(supportOnly ? '' : 'support_session');
              }}
            >
              KConnect Support
            </Button>
            <Input
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              placeholder={vi ? 'Hành động' : 'Action (e.g. auth.login_success)'}
              className="w-56"
            />
            <Input
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              placeholder={vi ? 'Đối tượng' : 'Entity (user, channel…)'}
              className="w-40"
            />
          </div>
        </div>

        {owner && <SupportAccessPanel access={access} />}
        {error ? (
          <ErrorBanner message={vi ? 'Không tải được nhật ký.' : 'Failed to load audit logs'} />
        ) : isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : logs.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck className="h-5 w-5" />}
            title={vi ? 'Chưa có hoạt động phù hợp' : 'No audit events match'}
            description={
              vi
                ? 'Thử thay đổi bộ lọc hành động hoặc đối tượng.'
                : 'Adjust your action or entity filters to inspect recorded events.'
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)]">
            <table className="w-full text-left text-xs max-lg:block lg:min-w-[740px] max-lg:[&_td]:block max-lg:[&_td]:py-1 max-lg:[&_td]:max-w-full max-lg:[&_tr]:block max-lg:[&_tr]:py-3">
              <thead className="max-lg:hidden border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">{vi ? 'Thời gian' : 'Timestamp'}</th>
                  <th className="px-4 py-2.5 font-medium">{vi ? 'Hành động' : 'Action'}</th>
                  <th className="px-4 py-2.5 font-medium">{vi ? 'Đối tượng' : 'Entity'}</th>
                  <th className="px-4 py-2.5 font-medium">{vi ? 'Người thực hiện' : 'Actor'}</th>
                  <th className="px-4 py-2.5 font-medium">{vi ? 'Chi tiết' : 'Changes'}</th>
                </tr>
              </thead>
              <tbody className="max-lg:block divide-y divide-[var(--color-border)]">
                {logs.map((entry) => (
                  <tr key={entry.id} className="align-top">
                    <td className="px-4 py-2.5 font-mono text-[var(--color-ink-muted)] whitespace-nowrap">
                      {new Date(entry.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone="info">
                        {supportActions[entry.action]?.[vi ? 0 : 1] ?? entry.action}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[var(--color-ink)]">
                      {entry.entity_type === 'support_session'
                        ? vi
                          ? 'Phiên'
                          : 'Session'
                        : entry.entity_type}
                      {entry.entity_id ? `:${entry.entity_id.slice(-6)}` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--color-ink-secondary)]">
                      {entry.actor_type === 'platform' ? 'KConnect Support' : entry.actor_type}
                      {entry.actor_id ? ` (${entry.actor_id.slice(-6)})` : ''}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-[var(--color-ink-secondary)] max-w-md min-w-56 break-words [overflow-wrap:anywhere]">
                      {entry.actor_type === 'platform' ? (
                        <div className="space-y-1 font-sans text-xs">
                          <div className="font-medium">
                            {String(entry.changes.after?.reason ?? '')}
                          </div>
                          <div>
                            {[
                              entry.changes.after?.mode === 'elevated'
                                ? vi
                                  ? 'Được sửa'
                                  : 'Elevated'
                                : vi
                                  ? 'Chỉ đọc'
                                  : 'Read only',
                              entry.changes.after?.method,
                              entry.changes.after?.resource,
                              entry.changes.after?.outcome,
                              typeof entry.changes.after?.count === 'number'
                                ? entry.changes.after.count + (vi ? ' mục' : ' items')
                                : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                          {owner &&
                            access.policy?.support_access_requires_approval &&
                            entry.actor_id &&
                            entry.action === 'support_sessions.approval_requested' &&
                            entry.actor_id !== access.policy.approved_actor_id && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={access.busy}
                                onClick={() => access.save({ approve_actor_id: entry.actor_id })}
                              >
                                {vi ? 'Duyệt trong 1 giờ' : 'Approve for 1 hour'}
                              </Button>
                            )}
                        </div>
                      ) : (
                        JSON.stringify(entry.changes.after ?? entry.changes.before ?? {})
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {hasNextPage && (
          <Button
            variant="secondary"
            isLoading={isFetchingNextPage}
            onClick={() => void fetchNextPage()}
          >
            {vi ? 'Xem thêm' : 'Load more'}
          </Button>
        )}
      </div>
    </Can>
  );
}
