'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCatalogLabels } from '../catalog-labels';
import { Button, Dialog } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/lib/http/api.client';
import { connectAgentSocket } from '@/lib/socket/socket.client';
import { billingApi } from '../api/billing.api';
import { useCanManageBilling } from './BillingAccess';

export const BILLING_USAGE_QUERY_KEY = ['billing', 'usage'] as const;

export function BillingStatusBanner() {
  const user = useAuthStore((state) => state.user);
  const clearSession = useAuthStore((state) => state.clearSession);
  const canManage = useCanManageBilling();
  const t = useTranslations('billing');
  const labels = useCatalogLabels();
  const router = useRouter();
  const client = useQueryClient();
  const [prompt, setPrompt] = useState<'limit' | 'featureMissing' | null>(null);
  const workspaceId = user?.active_workspace_id;

  const { data: usage } = useQuery({
    queryKey: BILLING_USAGE_QUERY_KEY,
    queryFn: billingApi.getUsage,
    enabled: Boolean(workspaceId),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
  });

  useEffect(() => {
    if (!user) return;
    apiClient.setOnPaymentRequired((error) => {
      setPrompt(error.code === 'feature_not_in_plan' ? 'featureMissing' : 'limit');
    });
    return () => apiClient.setOnPaymentRequired(null);
  }, [user]);

  useEffect(() => {
    if (!workspaceId) return;
    const socket = connectAgentSocket({
      onSessionRevoked: () => {
        client.clear();
        clearSession();
        router.replace('/login?reason=session_revoked');
      },
    });
    if (!socket) return;

    function refresh() {
      void client.invalidateQueries({ queryKey: ['billing'] });
    }

    function onUpdate(event: { workspace_id: string }) {
      if (event.workspace_id === workspaceId) refresh();
    }

    socket.on('connect', refresh);
    socket.on('entitlements.updated', onUpdate);
    socket.on('billing.invoice_paid', onUpdate);
    return () => {
      socket.off('connect', refresh);
      socket.off('entitlements.updated', onUpdate);
      socket.off('billing.invoice_paid', onUpdate);
    };
  }, [workspaceId, client, clearSession, router]);

  if (!user) return null;
  const restricted = usage?.subscription_status === 'suspended' || usage?.is_restricted;
  const overdue = usage?.subscription_status === 'past_due';
  const hotMeter = usage?.meters.find(
    (meter) => !meter.unlimited && meter.percent !== null && meter.percent >= 80,
  );

  let notice = '';
  if (restricted) {
    notice = t('readOnly');
  } else if (overdue) {
    notice = t('late');
  } else if (hotMeter) {
    notice = t('meterWarning', {
      feature: labels.feature(hotMeter.feature),
      percent: hotMeter.percent ?? 0,
      used: hotMeter.used,
      limit: hotMeter.granted ?? 0,
    });
  }

  return (
    <>
      {notice && (
        <div
          role={restricted || overdue ? 'alert' : 'status'}
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-4 py-2 text-sm"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {notice}
          </span>
          {canManage && (
            <Link href="/settings/billing" className="font-semibold underline">
              {t('upgradeLink')}
            </Link>
          )}
        </div>
      )}
      <Dialog
        open={Boolean(prompt)}
        onOpenChange={(open) => {
          if (!open) setPrompt(null);
        }}
        title={t(prompt ?? 'limit')}
        description={t(canManage ? 'changePlan' : 'askOwner')}
      >
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={() => setPrompt(null)}>
            {t('dismiss')}
          </Button>
          {canManage && (
            <Button
              onClick={() => {
                setPrompt(null);
                router.push('/settings/billing#plans');
              }}
            >
              {t('compare')}
            </Button>
          )}
        </div>
      </Dialog>
    </>
  );
}
