'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { ReportType } from '@kconnect/shared';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  ShieldCheck,
  Star,
  Users,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  Input,
  Select,
  Skeleton,
  useToastContext,
} from '@/components/ui';
import { Can } from '@/features/auth/components/Can';
import { CHANNELS_QUERY_KEY, listChannels } from '@/features/channels/api/channels.api';
import { listTeams } from '@/features/settings/api/settings.api';
import { ApiClientError } from '@/lib/http/api.client';
import {
  downloadReportCsv,
  getAgentsReport,
  getCsatReport,
  getOverviewReport,
  getResponseTimesReport,
  getSlaReport,
  type ReportFilterParams,
} from '../api/reports.api';

function formatDateInput(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function daysAgoDate(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return formatDateInput(d);
}

export function formatDurationMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
}

const TABS: ReadonlyArray<{ id: ReportType; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'response_times', label: 'Response times' },
  { id: 'sla', label: 'SLA attainment' },
  { id: 'agents', label: 'Agents' },
  { id: 'csat', label: 'CSAT' },
];

export function ReportsDashboard() {
  const { pushToast } = useToastContext();
  const [activeTab, setActiveTab] = useState<ReportType>('overview');
  const [from, setFrom] = useState<string>(() => daysAgoDate(29));
  const [to, setTo] = useState<string>(() => formatDateInput(new Date()));
  const [teamId, setTeamId] = useState<string>('__all__');
  const [channelId, setChannelId] = useState<string>('__all__');

  const filters = useMemo<ReportFilterParams>(
    () => ({
      from,
      to,
      ...(teamId && teamId !== '__all__' ? { team_id: teamId } : {}),
      ...(channelId && channelId !== '__all__' ? { channel_id: channelId } : {}),
    }),
    [from, to, teamId, channelId],
  );

  const teamsQuery = useQuery({
    queryKey: ['teams'],
    queryFn: listTeams,
  });

  const channelsQuery = useQuery({
    queryKey: CHANNELS_QUERY_KEY,
    queryFn: listChannels,
  });

  const overviewQuery = useQuery({
    queryKey: ['reports', 'overview', filters],
    queryFn: () => getOverviewReport(filters),
    enabled: activeTab === 'overview',
  });

  const responseTimesQuery = useQuery({
    queryKey: ['reports', 'response_times', filters],
    queryFn: () => getResponseTimesReport(filters),
    enabled: activeTab === 'response_times',
  });

  const slaQuery = useQuery({
    queryKey: ['reports', 'sla', filters],
    queryFn: () => getSlaReport(filters),
    enabled: activeTab === 'sla',
  });

  const agentsQuery = useQuery({
    queryKey: ['reports', 'agents', filters],
    queryFn: () => getAgentsReport(filters),
    enabled: activeTab === 'agents',
  });

  const csatQuery = useQuery({
    queryKey: ['reports', 'csat', filters],
    queryFn: () => getCsatReport(filters),
    enabled: activeTab === 'csat',
  });

  const exportMutation = useMutation({
    mutationFn: () => downloadReportCsv(activeTab, filters),
    onSuccess: ({ filename, content }) => {
      if (typeof window !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      }
      pushToast({ tone: 'success', title: `Exported ${filename}` });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'CSV export failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to export report',
      });
    },
  });

  const applyPreset = (days: number) => {
    setFrom(daysAgoDate(days - 1));
    setTo(formatDateInput(new Date()));
  };

  const teamOptions = [
    { value: '__all__', label: 'All teams' },
    ...(teamsQuery.data ?? []).map((team) => ({ value: team.id, label: team.name })),
  ];

  const channelOptions = [
    { value: '__all__', label: 'All channels' },
    ...(channelsQuery.data ?? []).map((ch) => ({
      value: ch.id,
      label: `${ch.name} (${ch.type})`,
    })),
  ];

  return (
    <Can
      roles={['manager', 'admin']}
      fallback={
        <div className="p-6">
          <EmptyState
            icon={<BarChart3 className="h-5 w-5" />}
            title="Manager or Admin access required"
            description="Reporting and CSV exports are restricted to managers and administrators."
          />
        </div>
      }
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border)] pb-4">
          <div>
            <h1 className="text-xl font-semibold text-[var(--color-fg)]">Reports &amp; Insights</h1>
            <p className="mt-1 text-sm text-[var(--color-fg-muted)]">
              Track ticket volume, response speeds, SLA attainment, agent workload, and CSAT.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            isLoading={exportMutation.isPending}
            onClick={() => exportMutation.mutate()}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export CSV
          </Button>
        </header>

        {/* Filters */}
        <section
          aria-label="Report filters"
          className="grid grid-cols-1 gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 sm:grid-cols-2 lg:grid-cols-5"
        >
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-[var(--color-fg-muted)]">Range presets</span>
            <div className="flex flex-wrap gap-1.5">
              <Button type="button" size="sm" variant="ghost" onClick={() => applyPreset(7)}>
                7d
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => applyPreset(30)}>
                30d
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => applyPreset(90)}>
                90d
              </Button>
            </div>
          </div>

          <Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <Select label="Team" value={teamId} onValueChange={setTeamId} options={teamOptions} />
          <Select
            label="Channel"
            value={channelId}
            onValueChange={setChannelId}
            options={channelOptions}
          />
        </section>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Report sections"
          className="flex flex-wrap gap-1.5 border-b border-[var(--color-border)] pb-2"
        >
          {TABS.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-[var(--radius-sm)] px-3 py-1.5 text-sm font-medium transition-colors ${
                  selected
                    ? 'bg-[var(--color-accent)] text-[var(--color-accent-fg)]'
                    : 'text-[var(--color-fg-muted)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-fg)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Overview Tab */}
        {activeTab === 'overview' && (
          <section role="tabpanel" aria-label="Overview report" className="flex flex-col gap-5">
            {overviewQuery.isLoading ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
              </div>
            ) : overviewQuery.isError ? (
              <ErrorBanner
                message={overviewQuery.error.message}
                onRetry={() => void overviewQuery.refetch()}
              />
            ) : overviewQuery.data ? (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <KpiCard label="Created" value={String(overviewQuery.data.totals.created)} />
                  <KpiCard label="Resolved" value={String(overviewQuery.data.totals.resolved)} />
                  <KpiCard label="Closed" value={String(overviewQuery.data.totals.closed)} />
                  <KpiCard
                    label="Open backlog"
                    value={String(overviewQuery.data.totals.open_backlog)}
                  />
                </div>

                {/* Accessible daily volume bar chart + legend */}
                <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[var(--color-fg)]">
                      Daily ticket volume
                    </h2>
                    <div className="flex items-center gap-3 text-xs text-[var(--color-fg-muted)]">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 rounded-xs bg-[var(--color-accent)]"
                          aria-hidden="true"
                        />
                        Created
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 rounded-xs border border-[var(--color-success)] bg-[var(--color-success)]/35"
                          aria-hidden="true"
                        />
                        Resolved
                      </span>
                    </div>
                  </div>
                  {overviewQuery.data.per_day.length === 0 ? (
                    <p className="text-sm text-[var(--color-fg-muted)]">
                      No tickets recorded in this date range.
                    </p>
                  ) : (
                    <div
                      role="img"
                      aria-label={`Daily volume chart across ${overviewQuery.data.per_day.length} active days`}
                      className="flex flex-col gap-2"
                    >
                      {(() => {
                        const maxVal = Math.max(
                          1,
                          ...overviewQuery.data.per_day.flatMap((d) => [d.created, d.resolved]),
                        );
                        return overviewQuery.data.per_day.map((day) => (
                          <div
                            key={day.date}
                            className="grid grid-cols-[90px_1fr_auto] items-center gap-3 text-xs"
                          >
                            <span className="font-mono text-[var(--color-fg-muted)]">
                              {day.date}
                            </span>
                            <div className="flex flex-col gap-1">
                              <div className="h-2 w-full rounded-full bg-[var(--color-surface-subtle)]">
                                <div
                                  className="h-2 rounded-full bg-[var(--color-accent)]"
                                  style={{ width: `${Math.round((day.created / maxVal) * 100)}%` }}
                                />
                              </div>
                              <div className="h-2 w-full rounded-full bg-[var(--color-surface-subtle)]">
                                <div
                                  className="h-2 rounded-full bg-[var(--color-success)]"
                                  style={{ width: `${Math.round((day.resolved / maxVal) * 100)}%` }}
                                />
                              </div>
                            </div>
                            <span className="tabular-nums text-[var(--color-fg)]">
                              {day.created} created · {day.resolved} resolved
                            </span>
                          </div>
                        ));
                      })()}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <BreakdownCard
                    title="By channel"
                    rows={overviewQuery.data.by_channel.map((r) => ({
                      label: r.channel_type.replace('_', ' '),
                      count: r.count,
                    }))}
                  />
                  <BreakdownCard
                    title="By team"
                    rows={overviewQuery.data.by_team.map((r) => ({
                      label: r.team_name,
                      count: r.count,
                    }))}
                  />
                </div>
              </>
            ) : null}
          </section>
        )}

        {/* Response Times Tab */}
        {activeTab === 'response_times' && (
          <section
            role="tabpanel"
            aria-label="Response times report"
            className="flex flex-col gap-5"
          >
            {responseTimesQuery.isLoading ? (
              <Skeleton className="h-40" />
            ) : responseTimesQuery.isError ? (
              <ErrorBanner
                message={responseTimesQuery.error.message}
                onRetry={() => void responseTimesQuery.refetch()}
              />
            ) : responseTimesQuery.data ? (
              <>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-fg)]">
                      <Clock className="h-4 w-4" aria-hidden="true" />
                      First response time ({
                        responseTimesQuery.data.first_response.sample_count
                      }{' '}
                      tickets)
                    </div>
                    <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
                      <div>
                        <dt className="text-xs text-[var(--color-fg-muted)]">Median</dt>
                        <dd className="mt-1 text-lg font-semibold tabular-nums">
                          {formatDurationMs(responseTimesQuery.data.first_response.median_ms)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[var(--color-fg-muted)]">P90</dt>
                        <dd className="mt-1 text-lg font-semibold tabular-nums">
                          {formatDurationMs(responseTimesQuery.data.first_response.p90_ms)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[var(--color-fg-muted)]">Average</dt>
                        <dd className="mt-1 text-lg font-semibold tabular-nums">
                          {formatDurationMs(responseTimesQuery.data.first_response.average_ms)}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-fg)]">
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Resolution time ({responseTimesQuery.data.resolution.sample_count} tickets)
                    </div>
                    <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
                      <div>
                        <dt className="text-xs text-[var(--color-fg-muted)]">Median</dt>
                        <dd className="mt-1 text-lg font-semibold tabular-nums">
                          {formatDurationMs(responseTimesQuery.data.resolution.median_ms)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[var(--color-fg-muted)]">P90</dt>
                        <dd className="mt-1 text-lg font-semibold tabular-nums">
                          {formatDurationMs(responseTimesQuery.data.resolution.p90_ms)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[var(--color-fg-muted)]">Average</dt>
                        <dd className="mt-1 text-lg font-semibold tabular-nums">
                          {formatDurationMs(responseTimesQuery.data.resolution.average_ms)}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)]">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-xs text-[var(--color-fg-muted)]">
                      <tr>
                        <th className="px-4 py-2.5">Date</th>
                        <th className="px-4 py-2.5">Samples</th>
                        <th className="px-4 py-2.5">First response median</th>
                        <th className="px-4 py-2.5">Resolution median</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)] tabular-nums">
                      {responseTimesQuery.data.per_day.map((row) => (
                        <tr key={row.date}>
                          <td className="px-4 py-2.5 font-mono text-xs">{row.date}</td>
                          <td className="px-4 py-2.5">{row.sample_count}</td>
                          <td className="px-4 py-2.5">
                            {formatDurationMs(row.first_response_median_ms)}
                          </td>
                          <td className="px-4 py-2.5">
                            {formatDurationMs(row.resolution_median_ms)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </section>
        )}

        {/* SLA Tab */}
        {activeTab === 'sla' && (
          <section
            role="tabpanel"
            aria-label="SLA attainment report"
            className="flex flex-col gap-5"
          >
            {slaQuery.isLoading ? (
              <Skeleton className="h-40" />
            ) : slaQuery.isError ? (
              <ErrorBanner
                message={slaQuery.error.message}
                onRetry={() => void slaQuery.refetch()}
              />
            ) : slaQuery.data ? (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <KpiCard
                    label="Overall attainment"
                    value={
                      slaQuery.data.overall.attainment_pct !== null
                        ? `${slaQuery.data.overall.attainment_pct}%`
                        : '—'
                    }
                  />
                  <KpiCard label="SLA tracked" value={String(slaQuery.data.overall.tracked)} />
                  <KpiCard label="Met" value={String(slaQuery.data.overall.met)} />
                  <KpiCard label="Breached" value={String(slaQuery.data.overall.breached)} />
                </div>

                <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)]">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-xs text-[var(--color-fg-muted)]">
                      <tr>
                        <th className="px-4 py-2.5">Priority</th>
                        <th className="px-4 py-2.5">Tracked</th>
                        <th className="px-4 py-2.5">Met</th>
                        <th className="px-4 py-2.5">At risk</th>
                        <th className="px-4 py-2.5">Breached</th>
                        <th className="px-4 py-2.5">Attainment</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)] tabular-nums">
                      {slaQuery.data.by_priority.map((row) => (
                        <tr key={row.priority}>
                          <td className="px-4 py-2.5 font-medium capitalize">{row.priority}</td>
                          <td className="px-4 py-2.5">{row.tracked}</td>
                          <td className="px-4 py-2.5">
                            <span className="inline-flex items-center gap-1">
                              <ShieldCheck
                                className="h-3.5 w-3.5 text-[var(--color-success)]"
                                aria-hidden="true"
                              />
                              {row.met}
                            </span>
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="inline-flex items-center gap-1">
                              <AlertTriangle
                                className="h-3.5 w-3.5 text-[var(--color-warning)]"
                                aria-hidden="true"
                              />
                              {row.at_risk}
                            </span>
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="inline-flex items-center gap-1">
                              <XCircle
                                className="h-3.5 w-3.5 text-[var(--color-danger)]"
                                aria-hidden="true"
                              />
                              {row.breached}
                            </span>
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge
                              tone={
                                (row.attainment_pct ?? 100) >= 90
                                  ? 'success'
                                  : (row.attainment_pct ?? 100) >= 75
                                    ? 'warning'
                                    : 'danger'
                              }
                            >
                              {row.attainment_pct !== null ? `${row.attainment_pct}%` : '—'}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </section>
        )}

        {/* Agents Tab */}
        {activeTab === 'agents' && (
          <section role="tabpanel" aria-label="Agent performance report">
            {agentsQuery.isLoading ? (
              <Skeleton className="h-40" />
            ) : agentsQuery.isError ? (
              <ErrorBanner
                message={agentsQuery.error.message}
                onRetry={() => void agentsQuery.refetch()}
              />
            ) : agentsQuery.data && agentsQuery.data.agents.length === 0 ? (
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title="No agent activity in this range"
                description="Try widening the date range or removing team/channel filters."
              />
            ) : agentsQuery.data ? (
              <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)]">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-xs text-[var(--color-fg-muted)]">
                    <tr>
                      <th className="px-4 py-2.5">Agent</th>
                      <th className="px-4 py-2.5">Assigned</th>
                      <th className="px-4 py-2.5">Resolved</th>
                      <th className="px-4 py-2.5">Open load</th>
                      <th className="px-4 py-2.5">1st response (med)</th>
                      <th className="px-4 py-2.5">Resolution (med)</th>
                      <th className="px-4 py-2.5">CSAT</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)] tabular-nums">
                    {agentsQuery.data.agents.map((agent) => (
                      <tr key={agent.agent_id}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-[var(--color-fg)]">
                            {agent.full_name}
                          </div>
                          <div className="text-xs text-[var(--color-fg-muted)]">{agent.email}</div>
                        </td>
                        <td className="px-4 py-2.5">{agent.assigned_count}</td>
                        <td className="px-4 py-2.5">{agent.resolved_count}</td>
                        <td className="px-4 py-2.5">{agent.open_count}</td>
                        <td className="px-4 py-2.5">
                          {formatDurationMs(agent.first_response_median_ms)}
                        </td>
                        <td className="px-4 py-2.5">
                          {formatDurationMs(agent.resolution_median_ms)}
                        </td>
                        <td className="px-4 py-2.5">
                          {agent.csat_average !== null
                            ? `${agent.csat_average} / 5 (${agent.csat_count})`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        )}

        {/* CSAT Tab */}
        {activeTab === 'csat' && (
          <section role="tabpanel" aria-label="CSAT report" className="flex flex-col gap-5">
            {csatQuery.isLoading ? (
              <Skeleton className="h-40" />
            ) : csatQuery.isError ? (
              <ErrorBanner
                message={csatQuery.error.message}
                onRetry={() => void csatQuery.refetch()}
              />
            ) : csatQuery.data ? (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <KpiCard
                    label="Average rating"
                    value={
                      csatQuery.data.summary.average_rating !== null
                        ? `${csatQuery.data.summary.average_rating} / 5`
                        : '—'
                    }
                  />
                  <KpiCard
                    label="Positive (4–5★)"
                    value={
                      csatQuery.data.summary.positive_pct !== null
                        ? `${csatQuery.data.summary.positive_pct}%`
                        : '—'
                    }
                  />
                  <KpiCard
                    label="Total responses"
                    value={String(csatQuery.data.summary.total_responses)}
                  />
                </div>

                <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                  <h2 className="mb-3 text-sm font-semibold text-[var(--color-fg)]">
                    Rating distribution
                  </h2>
                  <div
                    role="img"
                    aria-label="CSAT star rating distribution from 5 stars down to 1 star"
                    className="flex flex-col gap-2"
                  >
                    {[...csatQuery.data.distribution].reverse().map((row) => (
                      <div
                        key={row.rating}
                        className="grid grid-cols-[64px_1fr_92px] items-center gap-3 text-xs"
                      >
                        <span className="inline-flex items-center gap-1 font-medium">
                          <Star className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                          {row.rating} star
                        </span>
                        <div className="h-2.5 w-full rounded-full bg-[var(--color-surface-subtle)]">
                          <div
                            className="h-2.5 rounded-full bg-[var(--color-accent)]"
                            style={{ width: `${row.pct}%` }}
                          />
                        </div>
                        <span className="text-right tabular-nums text-[var(--color-fg-muted)]">
                          {row.count} ({row.pct}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                  <h2 className="mb-3 text-sm font-semibold text-[var(--color-fg)]">
                    Recent comments
                  </h2>
                  {csatQuery.data.recent_comments.length === 0 ? (
                    <p className="text-sm text-[var(--color-fg-muted)]">No written comments yet.</p>
                  ) : (
                    <ul className="divide-y divide-[var(--color-border)]">
                      {csatQuery.data.recent_comments.map((item) => (
                        <li key={item.id} className="py-3 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-fg-muted)]">
                            <span className="font-medium text-[var(--color-fg)]">
                              {item.rating} / 5★ · {item.ticket_code ?? item.ticket_id}
                              {item.agent_name ? ` · ${item.agent_name}` : ''}
                            </span>
                            <time dateTime={item.submitted_at}>
                              {item.submitted_at.slice(0, 10)}
                            </time>
                          </div>
                          <p className="mt-1 text-[var(--color-fg)]">{item.comment}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            ) : null}
          </section>
        )}
      </div>
    </Can>
  );
}

function KpiCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
      <div className="text-xs font-medium text-[var(--color-fg-muted)]">{label}</div>
      <div className="mt-2 text-2xl font-semibold tabular-nums text-[var(--color-fg)]">{value}</div>
    </div>
  );
}

function BreakdownCard({
  title,
  rows,
}: {
  title: string;
  rows: ReadonlyArray<{ label: string; count: number }>;
}) {
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
      <h2 className="mb-3 text-sm font-semibold text-[var(--color-fg)]">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-[var(--color-fg-muted)]">No data available.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {rows.map((row) => {
            const pct = total > 0 ? Math.round((row.count / total) * 100) : 0;
            return (
              <li key={row.label} className="flex items-center justify-between gap-2">
                <span className="capitalize text-[var(--color-fg)]">{row.label}</span>
                <span className="tabular-nums text-[var(--color-fg-muted)]">
                  {row.count} ({pct}%)
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
