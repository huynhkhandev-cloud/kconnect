'use client';

import { useState } from 'react';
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
      await authApi.login(values);
      const me = await authApi.getMe();
      setSession(me.user, me.permissions);
      router.replace(safeNext);
    } catch (err) {
      if (!(err instanceof ApiClientError)) {
        setFormError(t('genericError'));
        return;
      }
      for (const detail of err.details ?? []) {
        if (detail.field === 'email' || detail.field === 'password') {
          setError(detail.field, { message: detail.issue });
        }
      }
      setFormError(err.message);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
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
