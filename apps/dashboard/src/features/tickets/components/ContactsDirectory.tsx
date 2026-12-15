'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ContactResponse } from '@kconnect/shared';
import { Ban, CheckCircle, Download, Search, Trash2, Users } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Input,
  Skeleton,
  useToastContext,
} from '@/components/ui';
import { Can } from '@/features/auth/components/Can';
import { ApiClientError } from '@/lib/http/api.client';
import {
  eraseContactPersonalData,
  exportContactData,
  listContacts,
  setContactBlocked,
} from '../api/tickets.api';

export function ContactsDirectory() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const [q, setQ] = useState('');
  const [eraseTarget, setEraseTarget] = useState<ContactResponse | null>(null);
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

  const exportMutation = useMutation({
    mutationFn: (contactId: string) => exportContactData(contactId),
    onSuccess: (bundle) => {
      if (typeof window !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([JSON.stringify(bundle, null, 2)], {
          type: 'application/json;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `kconnect-contact-${bundle.contact.id}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      }
      pushToast({
        title: 'Personal data exported',
        description: `Exported ${bundle.tickets.length} tickets and ${bundle.messages.length} messages.`,
        tone: 'success',
      });
    },
    onError: (err) => {
      pushToast({
        title: 'Export failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to export contact data',
        tone: 'danger',
      });
    },
  });

  const eraseMutation = useMutation({
    mutationFn: (contactId: string) => eraseContactPersonalData(contactId),
    onSuccess: (result) => {
      setEraseTarget(null);
      pushToast({
        title: 'Personal data erased',
        description: `Redacted ${result.messages_redacted} messages and removed ${result.attachments_removed} attachments.`,
        tone: 'warning',
      });
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
    },
    onError: (err) => {
      pushToast({
        title: 'Erasure failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to erase personal data',
        tone: 'danger',
      });
    },
  });

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[var(--color-ink)]">Contacts</h1>
          <p className="text-sm text-[var(--color-ink-muted)]">
            Customer profiles recognized across web chat and email channels.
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
        <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)]">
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
                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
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

                      <Can roles={['admin']}>
                        <Button
                          size="sm"
                          variant="ghost"
                          isLoading={exportMutation.isPending}
                          leftIcon={<Download className="h-3.5 w-3.5" />}
                          onClick={() => exportMutation.mutate(c.id)}
                        >
                          Export
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                          onClick={() => setEraseTarget(c)}
                        >
                          Erase PII
                        </Button>
                      </Can>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={Boolean(eraseTarget)}
        onOpenChange={(open) => {
          if (!open) setEraseTarget(null);
        }}
        title="Erase personal data"
        description="This permanently anonymizes this contact's profile, redacts message contents and CSAT comments, and removes uploaded attachments while preserving aggregate ticket counts. This action is audited and cannot be undone."
      >
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setEraseTarget(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            isLoading={eraseMutation.isPending}
            onClick={() => {
              if (eraseTarget) eraseMutation.mutate(eraseTarget.id);
            }}
          >
            Confirm permanent erasure
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
