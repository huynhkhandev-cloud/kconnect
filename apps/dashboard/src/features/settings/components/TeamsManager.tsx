'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, UsersRound } from 'lucide-react';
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
import { createTeam, deleteTeam, listTeams } from '../api/settings.api';

export function TeamsManager() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  const {
    data: teams = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ['admin-teams'],
    queryFn: listTeams,
  });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['admin-teams'] });

  const createMutation = useMutation({
    mutationFn: () =>
      createTeam({
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setName('');
      setDescription('');
      pushToast({ tone: 'success', title: 'Team created' });
      invalidate();
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Create failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to create team',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteTeam(id),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Team deleted' });
      invalidate();
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Cannot delete team',
        description: err instanceof ApiClientError ? err.message : 'Team has open tickets',
      });
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    createMutation.mutate();
  };

  return (
    <Can
      permission="settings:write"
      fallback={<ErrorBanner message="Only administrators can manage teams." />}
    >
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-[var(--color-ink)]">Teams</h1>
            <p className="text-sm text-[var(--color-ink-muted)]">
              Organize agents into queues with dedicated routing and business hours.
            </p>
          </div>
          <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>
            Create team
          </Button>
        </div>

        {error ? (
          <ErrorBanner message="Failed to load teams" />
        ) : isLoading ? (
          <Skeleton className="h-24" />
        ) : teams.length === 0 ? (
          <EmptyState
            icon={<UsersRound className="h-5 w-5" />}
            title="No teams created"
            description="Create support teams such as Billing, Technical, or Sales."
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {teams.map((team) => (
              <div
                key={team.id}
                className="flex items-start justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="font-semibold text-[var(--color-ink)] truncate">{team.name}</h2>
                    <Badge tone="neutral">{team.assignment_strategy}</Badge>
                  </div>
                  <p className="text-xs text-[var(--color-ink-muted)]">
                    {team.description || 'No description'}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete ${team.name}`}
                  onClick={() => deleteMutation.mutate(team.id)}
                >
                  <Trash2 className="h-4 w-4 text-[var(--color-danger)]" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <Dialog open={createOpen} onOpenChange={setCreateOpen} title="Create team">
          <form onSubmit={handleSubmit} className="space-y-3">
            <Input
              label="Team name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Input
              label="Description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" type="button" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" isLoading={createMutation.isPending}>
                Create
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </Can>
  );
}
