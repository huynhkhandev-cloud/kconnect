'use client';

import { useState, useRef, type FormEvent } from 'react';
import { useLocale } from 'next-intl';
import { Headset } from 'lucide-react';
import { Button, Dialog, ErrorBanner, Input } from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import { startSupport, type SupportSession } from './support.api';
import { useEnterSupport } from './SupportWorkspace';
import type { Workspace } from './workspaces.api';

export function SupportSessionForm({
  workspace,
  confirmRequired,
}: {
  workspace: Workspace;
  confirmRequired: boolean;
}) {
  const vi = useLocale() === 'vi';
  const enter = useEnterSupport();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<SupportSession['mode']>('read_only');
  const [reason, setReason] = useState('');
  const [ticket, setTicket] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = useRef('');
  const elevated = mode === 'elevated';
  const title = vi ? 'Vào chế độ hỗ trợ' : 'Enter support mode';
  const suspended = workspace.status === 'suspended';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || reason.trim().length < 10 || (elevated && confirmRequired && !confirmed)) return;
    setBusy(true);
    setError('');
    key.current ||= crypto.randomUUID();
    try {
      const session = await startSupport(
        workspace.id,
        mode,
        reason.trim(),
        ticket.trim(),
        confirmed,
        key.current,
      );
      enter({ session, workspaceName: workspace.name, suspended, reason: reason.trim() });
    } catch (err) {
      if (err instanceof ApiClientError && err.status < 500) key.current = '';
      setError(
        err instanceof ApiClientError && err.status === 403
          ? vi
            ? 'Hãy kiểm tra quyền và chờ chủ workspace phê duyệt trước khi thử lại.'
            : 'Check access and wait for workspace owner approval before retrying.'
          : vi
            ? 'Không thể bắt đầu phiên hỗ trợ.'
            : 'Could not start support session.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="sm" leftIcon={<Headset size={16} />} onClick={() => setOpen(true)}>
        {title}
      </Button>
      <Dialog
        open={open}
        title={title}
        description={workspace.name}
        className="max-h-[92dvh] overflow-y-auto"
        onOpenChange={(next) => {
          if (!busy) {
            setOpen(next);
            setMode('read_only');
            setConfirmed(false);
            setError('');
            key.current = '';
          }
        }}
      >
        <form
          className="grid gap-4 text-sm"
          onSubmit={submit}
          onChange={() => {
            key.current = '';
            setError('');
          }}
        >
          <fieldset disabled={busy} className="grid gap-3">
            <legend className="mb-2 font-medium">{vi ? 'Quyền truy cập' : 'Access mode'}</legend>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="mode"
                value="read_only"
                checked={!elevated}
                onChange={() => {
                  setMode('read_only');
                  setConfirmed(false);
                }}
              />
              {vi ? 'Chỉ đọc · 60 phút' : 'Read only · 60 minutes'}
            </label>
            {!suspended && (
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="mode"
                  value="elevated"
                  checked={elevated}
                  onChange={() => setMode('elevated')}
                />
                {vi ? 'Được sửa' : 'Elevated'} · {confirmRequired ? 30 : 60}{' '}
                {vi ? 'phút' : 'minutes'}
              </label>
            )}
            <Input
              required
              name="reason"
              label={
                vi ? 'Lý do hỗ trợ (ít nhất 10 ký tự)' : 'Support reason (10 characters minimum)'
              }
              minLength={10}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <Input
              name="ticket"
              label={vi ? 'Mã phiếu (tùy chọn)' : 'Ticket reference (optional)'}
              maxLength={128}
              value={ticket}
              onChange={(e) => setTicket(e.target.value)}
            />
            {elevated && confirmRequired && (
              <label className="flex gap-2 items-start">
                <input
                  className="mt-1"
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                {vi
                  ? 'Tôi xác nhận cần quyền chỉnh sửa trong phiên này.'
                  : 'I confirm this session requires write access.'}
              </label>
            )}
          </fieldset>
          {error && <ErrorBanner message={error} />}
          <Button
            type="submit"
            isLoading={busy}
            disabled={reason.trim().length < 10 || (elevated && confirmRequired && !confirmed)}
          >
            {vi ? 'Bắt đầu hỗ trợ' : 'Start support session'}
          </Button>
        </form>
      </Dialog>
    </>
  );
}
