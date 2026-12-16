'use client';

import { PolicyLinks } from '@/features/legal/PolicyLinks';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signupRequestSchema, type SlugAvailabilityResponse } from '@kconnect/shared';
import { Button, ErrorBanner, Input } from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import { authApi } from '../api/auth.api';
import { useAuthStore } from '../store/auth.store';

function toSlugPreview(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 36);
}

export function SignupForm() {
  const router = useRouter();
  const setSession = useAuthStore((state) => state.setSession);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [workspaceSlug, setWorkspaceSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [slugStatus, setSlugStatus] = useState<SlugAvailabilityResponse | null>(null);
  const [checkingSlug, setCheckingSlug] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleWorkspaceNameChange = (value: string) => {
    setWorkspaceName(value);
    if (!slugTouched) {
      setWorkspaceSlug(toSlugPreview(value));
      setSlugStatus(null);
    }
  };

  const handleCheckSlug = async (candidate: string) => {
    const normalized = candidate.trim().toLowerCase();
    if (normalized.length < 3) {
      setSlugStatus(null);
      return;
    }
    setCheckingSlug(true);
    try {
      const res = await authApi.checkSlugAvailable(normalized);
      setSlugStatus(res);
    } catch {
      setSlugStatus(null);
    } finally {
      setCheckingSlug(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const parsed = signupRequestSchema.safeParse({
      email,
      password,
      full_name: fullName,
      workspace_name: workspaceName,
      workspace_slug: workspaceSlug.trim() || undefined,
      locale: 'vi',
      time_zone: 'Asia/Ho_Chi_Minh',
      ...(honeypot ? { website: honeypot } : {}),
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Please review the highlighted fields');
      return;
    }

    setSubmitting(true);
    try {
      await authApi.signup(parsed.data);
      const me = await authApi.getMe();
      setSession(me.user, me.permissions);
      router.replace('/onboarding');
    } catch (err) {
      setFormError(err instanceof ApiClientError ? err.message : 'Unable to create workspace');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form method="post" className="space-y-4" onSubmit={(e) => void handleSubmit(e)} noValidate>
      {formError ? <ErrorBanner message={formError} /> : null}

      <Input
        label="Workspace name"
        name="workspace_name"
        placeholder="Acme Customer Care"
        value={workspaceName}
        onChange={(e) => handleWorkspaceNameChange(e.target.value)}
        required
      />

      <div className="space-y-1">
        <Input
          label="Workspace slug"
          name="workspace_slug"
          placeholder="acme-care"
          value={workspaceSlug}
          onChange={(e) => {
            setSlugTouched(true);
            setWorkspaceSlug(e.target.value.toLowerCase());
            setSlugStatus(null);
          }}
          onBlur={() => void handleCheckSlug(workspaceSlug)}
          hint="3-40 lowercase letters, numbers, or hyphens."
        />
        {checkingSlug ? (
          <p className="text-xs text-[var(--color-ink-muted)]">Checking availability…</p>
        ) : slugStatus ? (
          <p
            role="status"
            className={`text-xs font-medium ${
              slugStatus.available ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'
            }`}
          >
            {slugStatus.available
              ? `Slug "${slugStatus.slug}" is available`
              : `Slug "${slugStatus.slug}" is unavailable (${slugStatus.reason ?? 'invalid'})`}
          </p>
        ) : null}
      </div>

      <Input
        label="Full name"
        name="full_name"
        placeholder="Minh Nguyen"
        autoComplete="name"
        value={fullName}
        onChange={(e) => setFullName(e.target.value)}
        required
      />

      <Input
        label="Work email"
        name="email"
        type="email"
        placeholder="founder@company.com"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
      />

      <Input
        label="Password"
        name="password"
        type="password"
        placeholder="Minimum 10 characters"
        autoComplete="new-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
      />

      {/* Anti-abuse honeypot field hidden from human users & screen readers */}
      <div className="sr-only" aria-hidden="true">
        <label htmlFor="kc-signup-website">Website</label>
        <input
          id="kc-signup-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
        />
      </div>

      <PolicyLinks />

      <Button type="submit" className="w-full" disabled={submitting}>
        {submitting ? 'Creating Free workspace…' : 'Create Free workspace'}
      </Button>

      <p className="text-center text-sm text-[var(--color-ink-secondary)]">
        Already have an account?{' '}
        <Link
          href="/login"
          className="font-medium text-[var(--color-accent-ink)] underline-offset-2 hover:underline"
        >
          Sign in
        </Link>
      </p>
    </form>
  );
}
