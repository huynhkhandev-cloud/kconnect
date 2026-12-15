'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { passwordInputSchema } from '@kconnect/shared';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, ErrorBanner, Input } from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import { authApi } from '../api/auth.api';
import { useAuthStore } from '../store/auth.store';

const inviteFormSchema = z.object({
  full_name: z.string().trim().min(1).max(120),
  password: passwordInputSchema,
});

type InviteFormValues = z.infer<typeof inviteFormSchema>;

export function AcceptInviteForm() {
  const t = useTranslations('auth');
  const router = useRouter();
  const searchParams = useSearchParams();
  const setSession = useAuthStore((state) => state.setSession);
  const token = searchParams.get('token') ?? '';
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<InviteFormValues>({
    resolver: zodResolver(inviteFormSchema),
    defaultValues: { full_name: '', password: '' },
  });

  if (!token) {
    return (
      <div className="space-y-4">
        <ErrorBanner message={t('missingTokenBody')} />
        <Link
          href="/login"
          className="block text-center text-sm font-medium text-[var(--color-accent-ink)] hover:underline"
        >
          {t('backToLogin')}
        </Link>
      </div>
    );
  }

  const onSubmit = async (values: InviteFormValues) => {
    setFormError(null);
    try {
      await authApi.acceptInvite({
        token,
        full_name: values.full_name,
        password: values.password,
      });
      const me = await authApi.getMe();
      setSession(me.user, me.permissions);
      router.replace('/inbox');
    } catch (err) {
      if (!(err instanceof ApiClientError)) {
        setFormError(t('genericError'));
        return;
      }
      if (Array.isArray(err.details)) {
        for (const detail of err.details) {
          if (detail.field === 'full_name' || detail.field === 'password') {
            setError(detail.field, { message: detail.issue });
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
        label={t('fullNameLabel')}
        type="text"
        autoComplete="name"
        placeholder={t('fullNamePlaceholder')}
        required
        error={errors.full_name?.message}
        {...register('full_name')}
      />

      <Input
        label={t('newPasswordLabel')}
        type="password"
        autoComplete="new-password"
        hint={t('newPasswordHint')}
        required
        error={errors.password?.message}
        {...register('password')}
      />

      <Button type="submit" isLoading={isSubmitting} className="w-full">
        {isSubmitting ? t('activating') : t('acceptInviteButton')}
      </Button>
    </form>
  );
}
