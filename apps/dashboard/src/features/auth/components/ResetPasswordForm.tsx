'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { passwordInputSchema } from '@kconnect/shared';
import { CheckCircle2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, ErrorBanner, Input } from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import { authApi } from '../api/auth.api';

const resetFormSchema = z.object({
  new_password: passwordInputSchema,
});

type ResetFormValues = z.infer<typeof resetFormSchema>;

export function ResetPasswordForm() {
  const t = useTranslations('auth');
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [completed, setCompleted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ResetFormValues>({
    resolver: zodResolver(resetFormSchema),
    defaultValues: { new_password: '' },
  });

  if (!token) {
    return (
      <div className="space-y-4">
        <ErrorBanner message={t('missingTokenBody')} />
        <Link
          href="/forgot-password"
          className="block text-center text-sm font-medium text-[var(--color-accent-ink)] hover:underline"
        >
          {t('forgotTitle')}
        </Link>
      </div>
    );
  }

  if (completed) {
    return (
      <div className="space-y-4">
        <div
          role="status"
          className="rounded-[var(--radius-md)] border border-[var(--color-success-border)] bg-[var(--color-success-soft)] p-4"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2
              className="h-5 w-5 text-[var(--color-success)] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                {t('resetSuccessTitle')}
              </h2>
              <p className="text-xs text-[var(--color-ink-secondary)]">{t('resetSuccessBody')}</p>
            </div>
          </div>
        </div>
        <Link
          href="/login"
          className="inline-flex h-10 w-full items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-ink-inverse)] hover:bg-[var(--color-accent-hover)]"
        >
          {t('signInButton')}
        </Link>
      </div>
    );
  }

  const onSubmit = async (values: ResetFormValues) => {
    setFormError(null);
    try {
      await authApi.resetPassword({ token, new_password: values.new_password });
      setCompleted(true);
    } catch (err) {
      if (!(err instanceof ApiClientError)) {
        setFormError(t('genericError'));
        return;
      }
      if (Array.isArray(err.details)) {
        for (const detail of err.details) {
          if (detail.field === 'new_password' || detail.field === 'password') {
            setError('new_password', { message: detail.issue });
          }
        }
      }
      setFormError(err.message);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      {formError && <ErrorBanner message={formError} />}

      <Input
        label={t('newPasswordLabel')}
        type="password"
        autoComplete="new-password"
        hint={t('newPasswordHint')}
        required
        error={errors.new_password?.message}
        {...register('new_password')}
      />

      <Button type="submit" isLoading={isSubmitting} className="w-full">
        {isSubmitting ? t('resetting') : t('resetButton')}
      </Button>
    </form>
  );
}
