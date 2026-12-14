import Link from 'next/link';
import { MessageSquareCode } from 'lucide-react';

export default function SettingsPage() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-xl font-semibold text-[var(--color-ink)]">Settings</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          Manage channels, workspace access, business hours, and operational configuration.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Link
          href="/settings/channels"
          className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 transition-colors hover:border-[var(--color-accent)]"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-accent-subtle)] text-[var(--color-accent)]">
            <MessageSquareCode className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="text-sm font-semibold text-[var(--color-ink)]">Web Chat Channels</h2>
          <p className="text-xs text-[var(--color-ink-muted)]">
            Configure allowed origins, customize widget appearance, rotate tokens, and copy embed
            snippets.
          </p>
        </Link>
      </div>
    </div>
  );
}
