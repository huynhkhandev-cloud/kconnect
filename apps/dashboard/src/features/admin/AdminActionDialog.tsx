'use client';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, Input, useToastContext } from '@/components/ui';
import { apiClient, ApiClientError } from '@/lib/http/api.client';
import styles from './admin.module.css';

type ActionProps = {
  title: string;
  description: string;
  path: string;
  method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  elevated?: boolean;
  disabled?: boolean;
  children?: ReactNode;
  fields?: (form: FormData) => Record<string, unknown>;
  onConflict?: () => void;
  close: () => void;
};

export function AdminActionDialog({
  title,
  description,
  path,
  method = 'POST',
  elevated,
  children,
  fields,
  disabled,
  onConflict,
  close,
}: ActionProps) {
  const t = useTranslations('admin');
  const cache = useQueryClient();
  const { pushToast } = useToastContext();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<{ fingerprint: string; key: string } | null>(null);
  const pending = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || pending.current || reason.trim().length < 10) return;
    const form = new FormData(event.currentTarget);
    const body = { ...fields?.(form), reason: reason.trim() };
    const fingerprint = JSON.stringify({ path, method, body });
    if (request.current?.fingerprint !== fingerprint)
      request.current = { fingerprint, key: crypto.randomUUID() };
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      if (elevated)
        await apiClient.request('/admin/step-up', {
          method: 'POST',
          body: { password: form.get('password'), code: form.get('code') },
        });
      await apiClient.request('/admin/' + path, {
        method,
        body,
        headers: { 'Idempotency-Key': request.current.key },
      });
      await cache.invalidateQueries({ queryKey: ['admin'] });
      pushToast({ tone: 'success', title: title + ' · ' + t('saved') });
      close();
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 409 && onConflict) {
          onConflict();
          return;
        }
        const message =
          Array.isArray(err.details) && err.details.length
            ? err.details.map((field) => field.field + ' · ' + field.issue).join(', ')
            : err.message;
        setError([401, 403].includes(err.status) ? t('verifyFailed') : message);
      } else setError(t('changeFailed'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      title={title}
      description={description}
      className="max-h-[92dvh] overflow-y-auto [overflow-wrap:anywhere]"
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <form onSubmit={submit}>
        <fieldset className="grid min-w-0 grid-cols-1 gap-4 text-sm" disabled={busy}>
          {children}
          <label className={styles.field}>
            {t('reason')}
            <textarea
              rows={2}
              name="reason"
              required
              minLength={10}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {elevated && (
            <>
              <Input
                name="password"
                label={t('password')}
                type="password"
                required
                autoComplete="current-password"
              />
              <Input
                name="code"
                label={t('totp')}
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                inputMode="numeric"
                required
              />
            </>
          )}
          {error && (
            <p role="alert" className="text-[var(--color-danger)]">
              {error}
            </p>
          )}
          <div className={styles.actions}>
            <Button variant="secondary" type="button" onClick={close}>
              {t('cancel')}
            </Button>
            <Button type="submit" isLoading={busy} disabled={disabled || reason.trim().length < 10}>
              {t('confirm')}
            </Button>
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
}
