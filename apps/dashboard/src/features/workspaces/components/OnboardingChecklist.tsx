'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { OnboardingStatusResponse } from '@kconnect/shared';
import { CheckCircle2, Circle, MailCheck, MessageSquare, Sparkles, Users } from 'lucide-react';
import { Badge, Button, ErrorBanner, Skeleton } from '@/components/ui';
import { authApi } from '@/features/auth/api/auth.api';
import { ApiClientError } from '@/lib/http/api.client';

export function OnboardingChecklist() {
  const searchParams = useSearchParams();
  const verifyToken = searchParams.get('verify_token');

  const [status, setStatus] = useState<OnboardingStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        if (verifyToken) {
          await authApi.verifyEmail(verifyToken);
          if (active) setNotice('Your email has been verified. Team invitations are now unlocked.');
        }
        const data = await authApi.getOnboardingStatus();
        if (active) setStatus(data);
      } catch (err) {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Unable to load onboarding state');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [verifyToken]);

  const handleResend = async () => {
    setResending(true);
    setError(null);
    try {
      await authApi.resendVerification();
      setNotice('Verification email sent. Check your inbox.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to resend verification email');
    } finally {
      setResending(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  const steps = [
    {
      key: 'widget',
      title: 'Embed your live chat widget',
      description: 'Copy your channel embed snippet and whitelist your site domain.',
      done: Boolean(status?.has_channel),
      href: '/settings/channels',
      cta: 'Configure widget',
      icon: MessageSquare,
    },
    {
      key: 'invite',
      title: 'Invite your first teammate',
      description: 'Add an agent or manager to collaborate on customer tickets.',
      done: Boolean(status?.has_teammate),
      href: '/settings/users',
      cta: 'Invite teammate',
      icon: Users,
    },
    {
      key: 'canned',
      title: 'Customize a canned reply',
      description: 'Speed up first responses using reusable /shortcut templates.',
      done: Boolean(status?.has_canned_reply),
      href: '/settings/canned-responses',
      cta: 'Manage canned replies',
      icon: Sparkles,
    },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">
            Workspace onboarding
          </h1>
          <p className="mt-1 text-sm text-[var(--color-ink-secondary)]">
            Complete these quick steps to launch customer support on your Free workspace.
          </p>
        </div>
        {status ? (
          <Badge tone={status.completed_steps === status.total_steps ? 'success' : 'info'}>
            {status.completed_steps}/{status.total_steps} completed
          </Badge>
        ) : null}
      </header>

      {error ? <ErrorBanner message={error} /> : null}
      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--color-success-border)] bg-[var(--color-success-soft)] px-4 py-3 text-sm text-[var(--color-success)]"
        >
          {notice}
        </div>
      ) : null}

      {status && !status.email_verified ? (
        <section
          aria-label="Email verification required"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-warning-border)] bg-[var(--color-warning-soft)] p-4"
        >
          <div className="flex items-start gap-3">
            <MailCheck className="mt-0.5 h-5 w-5 text-[var(--color-warning)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                Verify your email address
              </h2>
              <p className="text-xs text-[var(--color-ink-secondary)]">
                Email verification is required before inviting teammates or enabling your widget on
                public origins.
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={resending}
            onClick={() => void handleResend()}
          >
            {resending ? 'Sending…' : 'Resend email'}
          </Button>
        </section>
      ) : null}

      <div className="space-y-3">
        {steps.map((step) => {
          const Icon = step.icon;
          return (
            <div
              key={step.key}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4"
            >
              <div className="flex items-start gap-3">
                {step.done ? (
                  <CheckCircle2
                    className="mt-0.5 h-5 w-5 text-[var(--color-success)]"
                    aria-label="Completed"
                  />
                ) : (
                  <Circle
                    className="mt-0.5 h-5 w-5 text-[var(--color-ink-muted)]"
                    aria-label="Pending"
                  />
                )}
                <div>
                  <div className="flex items-center gap-2">
                    <Icon className="h-4 w-4 text-[var(--color-accent-ink)]" aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-[var(--color-ink)]">{step.title}</h2>
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--color-ink-secondary)]">
                    {step.description}
                  </p>
                </div>
              </div>
              <Link
                href={step.href}
                className="inline-flex h-8 items-center rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-border)]"
              >
                {step.cta}
              </Link>
            </div>
          );
        })}
      </div>

      <div className="flex justify-end">
        <Link
          href="/inbox"
          className="inline-flex h-10 items-center rounded-lg bg-[var(--color-accent)] px-4 text-sm font-semibold text-[var(--color-ink-inverse)] hover:bg-[var(--color-accent-hover)]"
        >
          Go to Inbox
        </Link>
      </div>
    </div>
  );
}
