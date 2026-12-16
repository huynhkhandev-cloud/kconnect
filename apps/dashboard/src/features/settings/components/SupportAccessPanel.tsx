'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale } from 'next-intl';
import { Button, ErrorBanner, Select, Skeleton } from '@/components/ui';
import { readSupportPolicy, updateSupportPolicy } from '../api/settings.api';

export function useSupportPolicy(workspaceId: string, owner: boolean) {
  const queryClient = useQueryClient();
  const key = ['support-policy', workspaceId];
  const query = useQuery({
    queryKey: key,
    queryFn: readSupportPolicy,
    enabled: owner,
    refetchInterval: 30000,
  });
  const update = useMutation({
    mutationFn: updateSupportPolicy,
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      void queryClient.invalidateQueries({ queryKey: ['audit-logs', workspaceId] });
    },
  });
  return {
    policy: query.data,
    save: update.mutate,
    busy: update.isPending,
    error: query.error ?? update.error,
  };
}

export function SupportAccessPanel({ access }: { access: ReturnType<typeof useSupportPolicy> }) {
  const vi = useLocale() === 'vi';
  const { policy, save, busy, error } = access;
  if (!policy && !error) return <Skeleton className="h-24" />;
  return (
    <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3">
      <h2 className="font-medium text-sm">
        {vi ? 'Quyền truy cập của KConnect Support' : 'KConnect Support access'}
      </h2>
      {error && (
        <ErrorBanner
          message={
            vi ? 'Không thể cập nhật quyền hỗ trợ.' : 'Unable to load or update support settings.'
          }
        />
      )}
      {policy && (
        <>
          <div className="grid gap-4 text-sm lg:grid-cols-2 lg:items-center">
            <Select
              label={vi ? 'Gửi email khi bắt đầu phiên' : 'Email me when a session starts'}
              value={String(policy.notify_owner_on_support_access)}
              disabled={busy}
              onValueChange={(value) =>
                save({ notify_owner_on_support_access: value === 'null' ? null : value === 'true' })
              }
              options={[
                { value: 'null', label: vi ? 'Chỉ khi có quyền sửa' : 'Elevated access only' },
                { value: 'true', label: vi ? 'Mọi phiên' : 'All sessions' },
                { value: 'false', label: vi ? 'Tắt' : 'Off' },
              ]}
            />
            <div className="space-y-2">
              <label className="flex items-start gap-2">
                <input
                  className="mt-1"
                  type="checkbox"
                  disabled={busy}
                  checked={policy.support_access_requires_approval}
                  onChange={(event) =>
                    save({ support_access_requires_approval: event.target.checked })
                  }
                />
                {vi
                  ? 'Yêu cầu tôi duyệt trước khi chỉnh sửa'
                  : 'Require my approval for elevated access'}
              </label>
              <label className="flex items-start gap-2">
                <input
                  className="mt-1"
                  type="checkbox"
                  disabled={busy}
                  checked={policy.allow_support_to_reply}
                  onChange={(event) => save({ allow_support_to_reply: event.target.checked })}
                />
                {vi
                  ? 'Cho phép nhân viên hỗ trợ trả lời bằng tên riêng'
                  : 'Allow support staff to reply under their own names'}
              </label>
            </div>
          </div>
          {policy.approved_until && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                {vi ? 'Đã duyệt cho' : 'Approved for'} {policy.approved_actor_id?.slice(-6)}{' '}
                {vi ? 'đến' : 'until'} {new Date(policy.approved_until).toLocaleString()}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => save({ approve_actor_id: null })}
              >
                {vi ? 'Thu hồi' : 'Revoke'}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
