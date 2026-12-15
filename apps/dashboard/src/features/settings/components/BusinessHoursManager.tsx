'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Plus, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorBanner,
  Input,
  Skeleton,
  useToastContext,
} from '@/components/ui';
import { Can } from '@/features/auth/components/Can';
import { ApiClientError } from '@/lib/http/api.client';
import { createBusinessHours, deleteBusinessHours, listBusinessHours } from '../api/settings.api';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function BusinessHoursManager() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();

  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [timeZone, setTimeZone] = useState('Asia/Ho_Chi_Minh');
  const [startTime, setStartTime] = useState('08:30');
  const [endTime, setEndTime] = useState('18:00');
  const [holidays, setHolidays] = useState<Array<{ date: string; name: string }>>([]);
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const [isDefault, setIsDefault] = useState(true);

  const { data: schedules = [], isLoading } = useQuery({
    queryKey: ['settings-business-hours'],
    queryFn: listBusinessHours,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createBusinessHours({
        name: name.trim(),
        time_zone: timeZone.trim(),
        weekly_schedule: [1, 2, 3, 4, 5].map((day) => ({
          day,
          intervals: [{ start: startTime, end: endTime }],
        })),
        holidays,
        is_default: isDefault,
      }),
    onSuccess: () => {
      setOpen(false);
      setName('');
      setHolidays([]);
      setHolidayDate('');
      setHolidayName('');
      pushToast({ tone: 'success', title: 'Business hours saved' });
      void queryClient.invalidateQueries({ queryKey: ['settings-business-hours'] });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Save failed',
        description: err instanceof ApiClientError ? err.message : 'Invalid schedule',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteBusinessHours(id),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Schedule deleted' });
      void queryClient.invalidateQueries({ queryKey: ['settings-business-hours'] });
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    createMutation.mutate();
  };

  return (
    <Can
      permission="settings:write"
      fallback={<ErrorBanner message="Only administrators can manage business hours." />}
    >
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-[var(--color-ink)]">Business Hours</h1>
            <p className="text-sm text-[var(--color-ink-muted)]">
              Define operating hours so the chat widget displays online/offline availability
              accurately.
            </p>
          </div>
          <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>
            Add schedule
          </Button>
        </div>

        {isLoading ? (
          <Skeleton className="h-24" />
        ) : schedules.length === 0 ? (
          <EmptyState
            icon={<Clock className="h-5 w-5" />}
            title="No business hours configured"
            description="Add a default schedule with your workspace time zone."
          />
        ) : (
          <div className="space-y-3">
            {schedules.map((s) => (
              <div
                key={s.id}
                className="flex items-start justify-between gap-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <h2 className="font-semibold text-[var(--color-ink)]">{s.name}</h2>
                    <Badge tone="info">{s.time_zone}</Badge>
                    {s.is_default && <Badge tone="success">Default</Badge>}
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs text-[var(--color-ink-secondary)]">
                    {s.weekly_schedule.map((d) => (
                      <span
                        key={d.day}
                        className="rounded bg-[var(--color-surface-subtle)] px-2 py-0.5 font-mono"
                      >
                        {DAY_NAMES[d.day]}:{' '}
                        {d.intervals.map((i) => `${i.start}-${i.end}`).join(', ')}
                      </span>
                    ))}
                  </div>
                  {s.holidays.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1 text-[11px] text-[var(--color-ink-muted)]">
                      <span>Holidays:</span>
                      {s.holidays.map((h) => (
                        <Badge key={h.date} tone="warning">
                          {h.date} ({h.name})
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete ${s.name}`}
                  onClick={() => deleteMutation.mutate(s.id)}
                >
                  <Trash2 className="h-4 w-4 text-[var(--color-danger)]" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <Dialog open={open} onOpenChange={setOpen} title="Add business hours (Mon–Fri)">
          <form onSubmit={handleSubmit} className="space-y-3">
            <Input
              label="Schedule name"
              required
              placeholder="Vietnam Office Hours"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Input
              label="IANA Time Zone"
              required
              value={timeZone}
              onChange={(e) => setTimeZone(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Start (HH:mm)"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
              <Input
                label="End (HH:mm)"
                required
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
            <div className="space-y-2 border-t border-[var(--color-border)] pt-2">
              <span className="text-xs font-semibold text-[var(--color-ink)] block">
                Holidays (optional)
              </span>
              <div className="flex items-end gap-2">
                <Input
                  label="Date"
                  type="date"
                  value={holidayDate}
                  onChange={(e) => setHolidayDate(e.target.value)}
                />
                <Input
                  label="Holiday name"
                  placeholder="Tet / New Year"
                  value={holidayName}
                  onChange={(e) => setHolidayName(e.target.value)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!holidayDate || !holidayName.trim()}
                  onClick={() => {
                    setHolidays((prev) => [
                      ...prev.filter((h) => h.date !== holidayDate),
                      { date: holidayDate, name: holidayName.trim() },
                    ]);
                    setHolidayDate('');
                    setHolidayName('');
                  }}
                >
                  Add
                </Button>
              </div>
              {holidays.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {holidays.map((h) => (
                    <Badge key={h.date} tone="warning">
                      {h.date}: {h.name}{' '}
                      <button
                        type="button"
                        aria-label={`Remove holiday ${h.date}`}
                        className="ml-1 cursor-pointer"
                        onClick={() => setHolidays((prev) => prev.filter((x) => x.date !== h.date))}
                      >
                        ×
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-[var(--color-ink)]">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
              />
              Set as default workspace schedule
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" type="button" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" isLoading={createMutation.isPending}>
                Save schedule
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </Can>
  );
}
