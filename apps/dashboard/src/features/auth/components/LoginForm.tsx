'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { loginRequestSchema, type LoginRequest } from '@kconnect/shared';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { Button, ErrorBanner, Input } from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import { authApi } from '../api/auth.api';
import { useAuthStore } from '../store/auth.store';

export function LoginForm() {
  const t = useTranslations('auth');
  const router = useRouter();
  const searchParams = useSearchParams();
  const setSession = useAuthStore((state) => state.setSession);
  const [formError, setFormError] = useState<string | null>(null);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [verifyingMfa, setVerifyingMfa] = useState(false);

  const reason = searchParams.get('reason');
  const nextPath = searchParams.get('next');
  const safeNext =
    nextPath && nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/inbox';

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginRequest>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = async (values: LoginRequest) => {
    setFormError(null);
    try {
      const result = await authApi.login(values);
      if ('mfa_required' in result && result.mfa_required) {
        setChallengeToken(result.challenge_token);
        setMfaCode('');
        return;
      }
      const me = await authApi.getMe();
      setSession(me.user, me.permissions);
      router.replace(safeNext);
    } catch (err) {
      if (!(err instanceof ApiClientError)) {
        setFormError(t('genericError'));
        return;
      }
      if (Array.isArray(err.details)) {
        for (const detail of err.details) {
          if (detail.field === 'email' || detail.field === 'password') {
            setError(detail.field, { message: detail.issue });
          }
        }
      }
      setFormError(err.message);
    }
  };

  const onSubmitMfa = async (e: FormEvent) => {
    e.preventDefault();
    if (!challengeToken || mfaCode.trim().length < 6) {
      setFormError('Enter your 6-digit authenticator code or recovery code');
      return;
    }
    setFormError(null);
    setVerifyingMfa(true);
    try {
      await authApi.verifyMfaChallenge({
        challenge_token: challengeToken,
        code: mfaCode.trim(),
      });
      const me = await authApi.getMe();
      setSession(me.user, me.permissions);
      router.replace(safeNext);
    } catch (err) {
      setFormError(err instanceof ApiClientError ? err.message : t('genericError'));
    } finally {
      setVerifyingMfa(false);
    }
  };

  if (challengeToken) {
    return (
      <form key="mfa-form" method="post" onSubmit={onSubmitMfa} noValidate className="space-y-4">
        {formError && <ErrorBanner message={formError} />}
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-[var(--color-ink)]">Two-factor verification</h2>
          <p className="text-xs text-[var(--color-ink-muted)]">
            Enter the 6-digit code from your authenticator app or one of your recovery codes.
          </p>
        </div>
        <Input
          label="Verification code"
          placeholder="123456 or XXXXX-XXXXX"
          autoComplete="one-time-code"
          required
          value={mfaCode}
          onChange={(e) => setMfaCode(e.target.value)}
        />
        <Button type="submit" isLoading={verifyingMfa} className="w-full">
          Verify &amp; Sign in
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="w-full"
          onClick={() => {
            setChallengeToken(null);
            setMfaCode('');
            setFormError(null);
          }}
        >
          Back to sign in
        </Button>
      </form>
    );
  }

  return (
    <form
      key="login-form"
      method="post"
      onSubmit={handleSubmit(onSubmit)}
      noValidate
      className="space-y-4"
    >
      {reason && !formError && <ErrorBanner message={t('sessionExpired')} />}
      {formError && <ErrorBanner message={formError} />}

      <Input
        label={t('emailLabel')}
        type="email"
        autoComplete="email"
        placeholder={t('emailPlaceholder')}
        required
        error={errors.email?.message}
        {...register('email')}
      />

      <div className="space-y-1">
        <Input
          label={t('passwordLabel')}
          type="password"
          autoComplete="current-password"
          placeholder={t('passwordPlaceholder')}
          required
          error={errors.password?.message}
          {...register('password')}
        />
        <div className="flex justify-end pt-1">
          <Link
            href="/forgot-password"
            className="text-xs font-medium text-[var(--color-accent-ink)] hover:underline"
          >
            {t('forgotPasswordLink')}
          </Link>
        </div>
      </div>

      <Button type="submit" isLoading={isSubmitting} className="w-full">
        {isSubmitting ? t('signingIn') : t('signInButton')}
      </Button>
    </form>
  );
}
