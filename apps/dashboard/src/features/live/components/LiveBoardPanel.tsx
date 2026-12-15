'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { LiveBoardQuery, LiveTicket } from '@kconnect/shared';
import { AlertTriangle, Clock3, Eye, Inbox, MessagesSquare } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { Badge, Button, ErrorBanner, Skeleton } from '@/components/ui';
import { cn } from '@/lib/utils/cn.util';
import { fetchLiveBoard, LIVE_BOARD_KEY, LIVE_PAGE_SIZE } from '../api/live.api';
import { useLiveUpdates } from '../hooks/useLiveUpdates';
import { SupervisionDialog } from './SupervisionDialog';

const views = { active: MessagesSquare, queue: Inbox, at_risk: Clock3, breached: AlertTriangle };
type View = LiveBoardQuery['view'];

export function LiveBoardPanel() {
  const t = useTranslations('live');
  const presence = useTranslations('presence');
  const format = useFormatter();
  const [view, setView] = useState<View>('active');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<LiveTicket | null>(null);
  const connected = useLiveUpdates(selected?.id ?? null);
  const board = useQuery({
    queryKey: [...LIVE_BOARD_KEY, view, page],
    queryFn: ({ signal }) => fetchLiveBoard(view, page, signal),
    staleTime: 0,
    refetchInterval: connected ? 60000 : 10000,
  });
  const data = board.data;
  const agents = new Map(data?.agents.map((agent) => [agent.id, agent]));
  const pageCount = Math.max(1, Math.ceil((data?.totals[view] ?? 0) / LIVE_PAGE_SIZE));
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight">{t('title')}</h1>
        <Badge tone={connected ? 'success' : 'warning'}>
          <span role="status">{t(connected ? 'connected' : 'reconnecting')}</span>
        </Badge>
      </header>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-live="polite">
        {(Object.keys(views) as View[]).map((key) => {
          const Icon = views[key];
          return (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => {
                setPage(1);
                setView(key);
              }}
              className={cn(
                'cursor-pointer rounded-[var(--radius-md)] border p-3 text-left transition-colors hover:border-accent sm:p-4',
                key === view
                  ? 'border-accent bg-accent-soft text-accent-ink'
                  : 'border-border bg-surface text-ink-secondary',
              )}
            >
              <span className="flex items-center gap-2 text-xs font-medium sm:text-sm">
                <Icon aria-hidden className="size-4 shrink-0" />
                {t(key)}
              </span>
              <span className="mt-2 block text-2xl font-semibold tabular-nums">
                {data?.totals[key] ?? '—'}
              </span>
            </button>
          );
        })}
      </div>
      {board.isError && (
        <ErrorBanner
          message={t('error')}
          retryLabel={t('retry')}
          onRetry={() => void board.refetch()}
        />
      )}
      {board.isPending && <Skeleton className="h-64 w-full" />}
      {data && (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <section className="min-w-0 rounded-[var(--radius-lg)] border border-border bg-surface">
            <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">
              {t('conversations')}
            </h2>
            {!data.tickets.length && (
              <p className="p-6 text-center text-sm text-ink-muted">{t('empty')}</p>
            )}
            <ul className="divide-y divide-border">
              {data.tickets.map((ticket) => {
                const atRisk = ticket.sla_status === 'at_risk' || ticket.sla_status === 'breached';
                const assignee = ticket.assignee_id
                  ? (agents.get(ticket.assignee_id)?.full_name ?? t('unknown'))
                  : t('unassigned');
                const time =
                  atRisk && ticket.due_at
                    ? ticket.due_at
                    : ticket.assignee_id
                      ? ticket.last_message_at
                      : (ticket.queued_at ?? ticket.created_at);
                const label =
                  atRisk && ticket.due_at ? 'deadline' : ticket.assignee_id ? 'last' : 'waiting';
                return (
                  <li
                    key={ticket.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-surface-subtle"
                  >
                    <div className="min-w-0 flex-1 basis-52 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-ink-secondary">{ticket.code}</span>
                        {atRisk && (
                          <Badge tone={ticket.sla_status === 'at_risk' ? 'warning' : 'danger'}>
                            {t(ticket.sla_status)}
                          </Badge>
                        )}
                        {(ticket.priority === 'urgent' || ticket.priority === 'high') && (
                          <Badge tone="info">{t(ticket.priority)}</Badge>
                        )}
                      </div>
                      <h3 className="break-words text-sm font-semibold">{ticket.subject}</h3>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-secondary">
                        <span>{assignee}</span>
                        <time dateTime={time}>
                          {t(label)}{' '}
                          {format.dateTime(new Date(time), {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </time>
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={t('supervise') + ' ' + ticket.code}
                      leftIcon={<Eye className="size-4" />}
                      onClick={() => setSelected(ticket)}
                    >
                      {t('supervise')}
                    </Button>
                  </li>
                );
              })}
            </ul>
            {(page > 1 || pageCount > 1) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-3 text-xs">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  {t('previous')}
                </Button>
                <span>
                  {page} / {pageCount}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={page >= pageCount}
                  onClick={() => setPage(page + 1)}
                >
                  {t('next')}
                </Button>
              </div>
            )}
          </section>
          <section className="rounded-[var(--radius-lg)] border border-border bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-1 border-b border-border px-4 py-3">
              <h2 className="text-sm font-semibold">{t('agents')}</h2>
              <span className="text-xs text-ink-muted">{t('capacity')}</span>
            </div>
            <ul className="divide-y divide-border">
              {data.agents.map((agent) => (
                <li key={agent.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{agent.full_name}</p>
                    <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-secondary">
                      <span
                        aria-hidden
                        className="size-2 rounded-full"
                        style={{
                          backgroundColor: 'var(--color-presence-' + agent.availability + ')',
                        }}
                      />
                      {presence(agent.availability)}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-sm tabular-nums">
                    {agent.open_ticket_count} / {agent.max_concurrent_tickets}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
      {selected && (
        <SupervisionDialog
          key={selected.id}
          selected={selected}
          agents={data?.agents ?? []}
          close={() => setSelected(null)}
        />
      )}
    </div>
  );
}
