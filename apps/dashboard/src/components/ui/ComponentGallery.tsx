'use client';

import { useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Inbox } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorBanner,
  Input,
  Select,
  Skeleton,
  Tooltip,
  useToastContext,
} from './index';
import { LanguageToggle } from './LanguageToggle';
import { ThemeToggle } from './ThemeToggle';

export function ComponentGallery() {
  const [priority, setPriority] = useState('normal');
  const [dialogOpen, setDialogOpen] = useState(false);
  const { pushToast } = useToastContext();

  return (
    <main className="mx-auto max-w-4xl p-6 sm:p-10 space-y-10 bg-[var(--color-canvas)] text-[var(--color-ink)]">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--color-border)] pb-5">
        <div>
          <p className="font-mono text-xs uppercase tracking-wider text-[var(--color-accent-ink)]">
            KConnect Design System
          </p>
          <h1 className="text-2xl font-semibold tracking-tight mt-1">
            Warm Slate Workbench Primitives
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <LanguageToggle />
          <ThemeToggle />
        </div>
      </header>

      <section aria-labelledby="gallery-buttons" className="space-y-3">
        <h2 id="gallery-buttons" className="text-base font-semibold">
          Buttons
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary">Primary Action</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button isLoading>Loading</Button>
          <Button disabled>Disabled</Button>
        </div>
      </section>

      <section aria-labelledby="gallery-badges" className="space-y-3">
        <h2 id="gallery-badges" className="text-base font-semibold">
          Semantic Status Badges
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="neutral">Offline</Badge>
          <Badge tone="info" icon={<Clock className="h-3 w-3" />}>
            Pending SLA
          </Badge>
          <Badge tone="success" icon={<CheckCircle2 className="h-3 w-3" />}>
            SLA Met
          </Badge>
          <Badge tone="warning" icon={<Clock className="h-3 w-3" />}>
            At Risk · 04:12
          </Badge>
          <Badge tone="danger" icon={<AlertCircle className="h-3 w-3" />}>
            Breached
          </Badge>
        </div>
      </section>

      <section aria-labelledby="gallery-inputs" className="space-y-4 max-w-md">
        <h2 id="gallery-inputs" className="text-base font-semibold">
          Form Controls
        </h2>
        <Input
          label="Customer Email"
          type="email"
          placeholder="customer@example.com"
          hint="Used for ticket reply notifications."
        />
        <Input
          label="Ticket Subject"
          defaultValue="A"
          error="Subject must be at least 3 characters."
          required
        />
        <Select
          label="Ticket Priority"
          value={priority}
          onValueChange={setPriority}
          options={[
            { value: 'low', label: 'Low' },
            { value: 'normal', label: 'Normal' },
            { value: 'high', label: 'High' },
            { value: 'urgent', label: 'Urgent' },
          ]}
        />
      </section>

      <section aria-labelledby="gallery-overlays" className="space-y-3">
        <h2 id="gallery-overlays" className="text-base font-semibold">
          Overlays & Feedback
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <Dialog
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            title="Transfer Ticket"
            description="Select a destination team and leave a short handover note."
            trigger={<Button variant="secondary">Open Dialog</Button>}
          >
            <div className="space-y-4">
              <Input label="Handover note" placeholder="Customer needs billing refund review" />
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setDialogOpen(false)}>
                  Cancel
                </Button>
                <Button onClick={() => setDialogOpen(false)}>Confirm</Button>
              </div>
            </div>
          </Dialog>

          <Tooltip content="Press E to resolve the active conversation">
            <Button variant="secondary">Hover for Tooltip</Button>
          </Tooltip>

          <Button
            variant="secondary"
            onClick={() =>
              pushToast({
                tone: 'success',
                title: 'Ticket claimed',
                description: 'Assigned to you and moved to Open.',
              })
            }
          >
            Trigger Toast
          </Button>
        </div>

        <ErrorBanner
          message="Could not reach the realtime gateway. Retrying automatically."
          onRetry={() => pushToast({ tone: 'info', title: 'Reconnecting…' })}
        />

        <div className="space-y-2 max-w-md">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
        </div>

        <EmptyState
          icon={<Inbox className="h-5 w-5" />}
          title="No open tickets in queue"
          description="Incoming web chat conversations will stream here automatically."
          action={<Button size="sm">Refresh Queue</Button>}
        />
      </section>
    </main>
  );
}
