'use client';

import { useState } from 'react';
import Link from 'next/link';
import { zodResolver } from '@hookform/resolvers/zod';
import { forgotPasswordRequestSchema, type ForgotPasswordRequest } from '@kconnect/shared';
import { CheckCircle2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { Button, ErrorBanner, Input } from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import { authApi } from '../api/auth.api';

export function ForgotPasswordForm() {
  const t = useTranslations('auth');
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordRequest>({
    resolver: zodResolver(forgotPasswordRequestSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = async (values: ForgotPasswordRequest) => {
    setFormError(null);
    try {
      await authApi.forgotPassword(values);
      setSubmitted(true);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setFormError(err.message);
        return;
      }
      setFormError(t('genericError'));
    }
  };

  if (submitted) {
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
                {t('forgotSentTitle')}
              </h2>
              <p className="text-xs text-[var(--color-ink-secondary)]">{t('forgotSentBody')}</p>
            </div>
          </div>
        </div>
        <Link
          href="/login"
          className="block text-center text-sm font-medium text-[var(--color-accent-ink)] hover:underline"
        >
          {t('backToLogin')}
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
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

      <Button type="submit" isLoading={isSubmitting} className="w-full">
        {isSubmitting ? t('sending') : t('sendResetButton')}
      </Button>

      <div className="text-center">
        <Link
          href="/login"
          className="text-xs font-medium text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] hover:underline"
        >
          {t('backToLogin')}
        </Link>
      </div>
    </form>
  );
}
