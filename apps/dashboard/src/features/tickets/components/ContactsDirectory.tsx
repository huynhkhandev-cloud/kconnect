'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCircle, Search, Users } from 'lucide-react';
import { Badge, Button, EmptyState, Input, Skeleton, useToastContext } from '@/components/ui';
import { listContacts, setContactBlocked } from '../api/tickets.api';

export function ContactsDirectory() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const [q, setQ] = useState('');
  const { data: contacts = [], isLoading } = useQuery({
    queryKey: ['contacts', q],
    queryFn: () => listContacts(q || undefined),
  });

  const blockMutation = useMutation({
    mutationFn: ({ id, blocked }: { id: string; blocked: boolean }) =>
      setContactBlocked(id, blocked),
    onSuccess: (updated) => {
      pushToast({
        title: updated.is_blocked ? 'Contact blocked' : 'Contact unblocked',
        tone: updated.is_blocked ? 'warning' : 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
    },
  });

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[var(--color-ink)]">Contacts</h1>
          <p className="text-sm text-[var(--color-ink-muted)]">
            Customer profiles recognized across web chat sessions.
          </p>
        </div>
        <div className="relative w-64">
          <Search
            className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[var(--color-ink-muted)]"
            aria-hidden="true"
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name or email…"
            className="pl-8"
          />
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : contacts.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title="No contacts found"
          description="Visitors who interact with your chat widget will appear here."
        />
      ) : (
        <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-xs text-[var(--color-ink-muted)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Email</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Tickets</th>
                <th className="px-4 py-2.5 font-medium">Last seen</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {contacts.map((c) => (
                <tr key={c.id} className="hover:bg-[var(--color-surface-subtle)]/50">
                  <td className="px-4 py-2.5 font-medium text-[var(--color-ink)]">
                    {c.name ?? 'Anonymous'}
                  </td>
                  <td className="px-4 py-2.5 text-[var(--color-ink-secondary)]">
                    {c.email ?? '—'}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <Badge tone={c.is_identity_verified ? 'success' : 'neutral'}>
                        {c.is_identity_verified ? 'Verified' : 'Visitor'}
                      </Badge>
                      {c.is_blocked && <Badge tone="danger">Blocked</Badge>}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs">{c.ticket_count}</td>
                  <td className="px-4 py-2.5 text-xs text-[var(--color-ink-muted)]">
                    {new Date(c.last_seen_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      isLoading={blockMutation.isPending}
                      leftIcon={
                        c.is_blocked ? (
                          <CheckCircle className="h-3.5 w-3.5" />
                        ) : (
                          <Ban className="h-3.5 w-3.5" />
                        )
                      }
                      onClick={() => blockMutation.mutate({ id: c.id, blocked: !c.is_blocked })}
                    >
                      {c.is_blocked ? 'Unblock' : 'Block'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
