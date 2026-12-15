'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LiveBoard, LiveTicket, TicketMessageResponse } from '@kconnect/shared';
import { useFormatter, useTranslations } from 'next-intl';
import { Button, Dialog, ErrorBanner, Select, Skeleton, useToastContext } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import {
  getTicketById,
  TICKETS_QUERY_KEY,
  TICKET_COUNTS_QUERY_KEY,
} from '@/features/tickets/api/tickets.api';
import { ApiClientError } from '@/lib/http/api.client';
import { assignLiveTicket, LIVE_BOARD_KEY, readConversation } from '../api/live.api';

interface Props {
  selected: LiveTicket;
  agents: LiveBoard['agents'];
  close: () => void;
}

export function SupervisionDialog({ selected, agents, close }: Props) {
  const t = useTranslations('live');
  const format = useFormatter();
  const me = useAuthStore((s) => s.user?.id);
  const [target, setTarget] = useState('');
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const transcript = useRef<HTMLDivElement>(null);
  const queryKey = ['live-conversation', selected.id];
  const conversation = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const cached = queryClient.getQueryData<{ messages: TicketMessageResponse[] }>(queryKey);
      const [ticket, messages] = await Promise.all([
        getTicketById(selected.id),
        readConversation(selected.id, cached?.messages ?? [], signal),
      ]);
      return { ticket, messages };
    },
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 30000,
  });
  const ticket = conversation.data?.ticket;
  const messages = conversation.data?.messages;
  useEffect(() => {
    const element = transcript.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages?.length]);

  const assign = useMutation({
    mutationFn: (assigneeId: string) =>
      assignLiveTicket(selected.id, { assignee_id: assigneeId, expected_version: ticket!.version }),
    onSuccess: () => {
      for (const key of [
        LIVE_BOARD_KEY,
        TICKETS_QUERY_KEY,
        TICKET_COUNTS_QUERY_KEY,
        ['ticket', selected.id],
      ]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
      pushToast({ tone: 'success', title: t('assigned') });
      close();
    },
    onError: () => {
      void conversation.refetch();
    },
  });
  const current = ticket?.assignee_id;
  const assignee = current
    ? (agents.find((a) => a.id === current)?.full_name ?? t('unknown'))
    : t('unassigned');
  const options = agents
    .filter((a) => a.id !== current && a.id !== me)
    .map((a) => ({ value: a.id, label: a.full_name }));
  const closed = ticket?.status === 'resolved' || ticket?.status === 'closed';
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={selected.code + ' · ' + selected.subject}
      description={t('readOnly') + ' · ' + assignee}
      className="max-h-[92dvh] overflow-y-auto break-words sm:max-w-2xl"
    >
      {conversation.isPending && <Skeleton className="h-40" />}
      {conversation.isError && (
        <ErrorBanner
          message={t('error')}
          retryLabel={t('retry')}
          onRetry={() => void conversation.refetch()}
        />
      )}
      {messages && (
        <div
          ref={transcript}
          role="log"
          aria-label={t('conversations')}
          tabIndex={0}
          className="max-h-[46dvh] space-y-3 overflow-y-auto rounded-[var(--radius-md)] border border-border bg-canvas p-3"
        >
          {!messages.length && <p className="text-sm text-ink-secondary">{t('noMessages')}</p>}
          {messages.map((message) => (
            <article
              key={message.id}
              className="space-y-1 rounded-[var(--radius-md)] bg-surface p-3 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
                <strong>
                  {message.is_internal
                    ? t('note')
                    : (agents.find((a) => a.id === message.sender_id)?.full_name ??
                      t(message.sender_type))}
                </strong>
                <time dateTime={message.created_at}>
                  {format.dateTime(new Date(message.created_at), {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </time>
              </div>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.content}</p>
              {message.attachment_ids.length > 0 && (
                <p className="text-xs">
                  {t('files')} · {message.attachment_ids.length}
                </p>
              )}
            </article>
          ))}
        </div>
      )}
      {assign.isError && (
        <ErrorBanner
          className="mt-3"
          message={t(
            assign.error instanceof ApiClientError && assign.error.status === 409
              ? 'conflict'
              : 'assignmentFailed',
          )}
        />
      )}
      {closed && <p className="mt-3 text-sm">{t('closed')}</p>}
      {ticket && !closed && !conversation.isError && (
        <div className="mt-4 flex flex-wrap items-end gap-2">
          {options.length > 0 && (
            <>
              <Select
                className="min-w-0 flex-1 basis-44"
                ariaLabel={t('choose')}
                value={target}
                onValueChange={setTarget}
                options={options}
                placeholder={t('choose')}
              />
              <Button
                variant="secondary"
                disabled={!options.some((o) => o.value === target) || assign.isPending}
                onClick={() => assign.mutate(target)}
              >
                {t('reassign')}
              </Button>
            </>
          )}
          {me && current !== me && (
            <Button disabled={assign.isPending} onClick={() => assign.mutate(me)}>
              {t('takeOver')}
            </Button>
          )}
        </div>
      )}
    </Dialog>
  );
}
