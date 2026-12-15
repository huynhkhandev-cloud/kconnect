'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { renderCannedTemplate, type CannedResponseScope } from '@kconnect/shared';
import { MessageSquareQuote, Plus, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Input,
  Select,
  Skeleton,
  useToastContext,
} from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { ApiClientError } from '@/lib/http/api.client';
import {
  createCannedResponse,
  deleteCannedResponse,
  listAllCannedResponses,
} from '../api/settings.api';

export function CannedResponsesManager() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const user = useAuthStore((s) => s.user);

  const [open, setOpen] = useState(false);
  const [shortcut, setShortcut] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [scope, setScope] = useState<CannedResponseScope>('personal');
  const [search, setSearch] = useState('');

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['settings-canned', search],
    queryFn: () => listAllCannedResponses(search || undefined),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createCannedResponse({
        shortcut: shortcut.trim().replace(/^\/+/, ''),
        title: title.trim(),
        content: content.trim(),
        scope,
        is_active: true,
      }),
    onSuccess: () => {
      setOpen(false);
      setShortcut('');
      setTitle('');
      setContent('');
      pushToast({ tone: 'success', title: 'Canned response saved' });
      void queryClient.invalidateQueries({ queryKey: ['settings-canned'] });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Save failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to save canned response',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteCannedResponse(id),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Canned response deleted' });
      void queryClient.invalidateQueries({ queryKey: ['settings-canned'] });
    },
  });

  const previewText = renderCannedTemplate(content || 'Hi {{contact.name}}, I am {{agent.name}}.', {
    contact: { name: 'An Nguyen', email: 'an@example.com' },
    agent: { name: user?.full_name ?? 'Agent' },
    ticket: { code: 'KC-000042' },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    createMutation.mutate();
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[var(--color-ink)]">Canned Responses</h1>
          <p className="text-sm text-[var(--color-ink-muted)]">
            Reusable reply templates triggered by <code>/shortcut</code> in the inbox composer.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter shortcuts…"
            className="w-48"
          />
          <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>
            New reply
          </Button>
        </div>
      </div>

      {isLoading ? (
        <Skeleton className="h-24" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<MessageSquareQuote className="h-5 w-5" />}
          title="No canned responses"
          description="Create reusable snippets with variables like {{contact.name}} and {{ticket.code}}."
        />
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex items-start justify-between gap-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[var(--color-accent)]">
                    /{item.shortcut}
                  </span>
                  <span className="text-sm font-semibold text-[var(--color-ink)]">
                    {item.title}
                  </span>
                  <Badge tone="neutral">{item.scope}</Badge>
                </div>
                <p className="text-xs text-[var(--color-ink-secondary)] whitespace-pre-wrap">
                  {item.content}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Delete /${item.shortcut}`}
                onClick={() => deleteMutation.mutate(item.id)}
              >
                <Trash2 className="h-4 w-4 text-[var(--color-danger)]" />
              </Button>
            </div>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen} title="Create canned response">
        <form onSubmit={handleSubmit} className="space-y-3">
          <Input
            label="Shortcut (no spaces)"
            required
            placeholder="greeting"
            value={shortcut}
            onChange={(e) => setShortcut(e.target.value)}
          />
          <Input
            label="Title"
            required
            placeholder="Standard Greeting"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Select
            label="Scope"
            value={scope}
            onValueChange={(v) => setScope(v as CannedResponseScope)}
            options={[
              { value: 'personal', label: 'Personal' },
              ...(user?.role === 'admin' ? [{ value: 'global', label: 'Global (workspace)' }] : []),
            ]}
          />
          <label className="block text-xs font-medium text-[var(--color-ink)]">
            Content (supports {'{{contact.name}}'}, {'{{agent.name}}'}, {'{{ticket.code}}'})
            <textarea
              rows={4}
              required
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-2 text-sm text-[var(--color-ink)]"
            />
          </label>
          <div className="rounded-[var(--radius-sm)] bg-[var(--color-surface-subtle)] p-2.5 text-xs text-[var(--color-ink-secondary)]">
            <span className="font-semibold block mb-0.5">Live preview:</span>
            {previewText}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              Save
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
