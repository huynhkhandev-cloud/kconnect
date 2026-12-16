'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useLocale } from 'next-intl';
import { useMutation, useQuery } from '@tanstack/react-query';
import type {
  ChannelResponse,
  TicketMessageResponse,
  TicketResponse,
  WorkspaceMemberDto,
} from '@kconnect/shared';
import { RefreshCw, Search, Send } from 'lucide-react';
import { Button, ErrorBanner, Input } from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import { supportRequest, type SupportSession } from './support.api';
import styles from './admin.module.css';

function useSupportList<T>(session: SupportSession, path: string) {
  return useQuery({
    queryKey: ['support', path],
    queryFn: ({ signal }) => supportRequest<T[]>(session, path, { signal }),
  });
}

type SupportProps = { session: SupportSession; canWrite: boolean; onDenied: () => void };

export function SupportInbox(props: SupportProps) {
  const vi = useLocale() === 'vi';
  const [tab, setTab] = useState('tickets');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<TicketResponse | null>(null);
  const labels = {
    tickets: vi ? 'Hộp thư' : 'Inbox',
    channels: vi ? 'Kênh' : 'Channels',
    members: vi ? 'Thành viên' : 'Members',
  };
  return (
    <div className={styles.page}>
      <nav className={styles.workspaceNav}>
        {Object.entries(labels).map(([id, label]) => (
          <Button
            key={id}
            variant="ghost"
            size="sm"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </Button>
        ))}
      </nav>
      {tab === 'tickets' ? (
        <div className="grid gap-4 md:grid-cols-[minmax(260px,1fr)_2fr]">
          <section className={styles.panel}>
            <form
              className="flex items-end gap-2 mb-4"
              onSubmit={(event) => {
                event.preventDefault();
                setQ(String(new FormData(event.currentTarget).get('q') ?? '').trim());
                setSelected(null);
              }}
            >
              <div className="min-w-0 flex-1">
                <Input
                  label={vi ? 'Tìm phiếu' : 'Search tickets'}
                  name="q"
                  maxLength={120}
                  defaultValue={q}
                />
              </div>
              <Button type="submit" aria-label={vi ? 'Tìm' : 'Search'}>
                <Search size={16} />
              </Button>
            </form>
            <TicketList
              session={props.session}
              q={q}
              selected={selected?.id}
              select={setSelected}
            />
          </section>
          {selected ? (
            <Conversation key={selected.id} {...props} ticket={selected} />
          ) : (
            <p className={styles.muted}>
              {vi ? 'Chọn phiếu để đọc hội thoại.' : 'Select a ticket to read the conversation.'}
            </p>
          )}
        </div>
      ) : (
        <Directory session={props.session} channels={tab === 'channels'} />
      )}
    </div>
  );
}

function ListStatus({ failed, loading }: { failed: boolean; loading: boolean }) {
  const vi = useLocale() === 'vi';
  if (failed)
    return <ErrorBanner message={vi ? 'Không thể tải dữ liệu.' : 'Could not load data.'} />;
  return (
    <p className={styles.muted} role="status">
      {loading ? (vi ? 'Đang tải…' : 'Loading…') : vi ? 'Chưa có dữ liệu.' : 'No results.'}
    </p>
  );
}

function TicketList({
  session,
  q,
  select,
  selected,
}: {
  session: SupportSession;
  q: string;
  select: (ticket: TicketResponse) => void;
  selected?: string;
}) {
  const result = useSupportList<TicketResponse>(
    session,
    '/tickets?limit=50' + (q ? '&q=' + encodeURIComponent(q) : ''),
  );
  if (!result.data?.length)
    return <ListStatus failed={result.isError} loading={result.isPending} />;
  return (
    <div className="grid max-h-64 gap-1 overflow-y-auto md:max-h-[65dvh]">
      {result.data.map((ticket) => (
        <button
          key={ticket.id}
          type="button"
          aria-pressed={selected === ticket.id}
          onClick={() => select(ticket)}
          className="cursor-pointer rounded-md border border-transparent px-3 py-2 text-start text-sm hover:bg-[var(--color-surface-subtle)] aria-pressed:border-[var(--color-accent)]"
        >
          <span className={styles.muted}>
            {ticket.code} · {ticket.status}
          </span>
          <span className="block font-medium [overflow-wrap:anywhere]">{ticket.subject}</span>
        </button>
      ))}
    </div>
  );
}

function Directory({ session, channels }: { session: SupportSession; channels: boolean }) {
  const result = useSupportList<ChannelResponse | WorkspaceMemberDto>(
    session,
    channels ? '/channels' : '/workspaces/current/members',
  );
  return (
    <section className={styles.panel}>
      {result.data?.length ? (
        <dl>
          {result.data.map((item) => (
            <div className={styles.line} key={item.id}>
              <dt className="[overflow-wrap:anywhere]">
                {'name' in item ? item.name : item.full_name || item.email || item.user_id}
              </dt>
              <dd>{'name' in item ? item.type : item.role + ' · ' + item.status}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <ListStatus loading={result.isPending} failed={result.isError} />
      )}
    </section>
  );
}

function Conversation({
  session,
  canWrite,
  onDenied,
  ticket,
}: SupportProps & { ticket: TicketResponse }) {
  const locale = useLocale();
  const vi = locale === 'vi';
  const path = '/tickets/' + ticket.id + '/messages';
  const history = useSupportList<TicketMessageResponse>(session, path + '?limit=100');
  const [draft, setDraft] = useState('');
  const clientId = useRef('');
  const send = useMutation({
    mutationFn: (body: { content: string; client_message_id: string }) =>
      supportRequest<TicketMessageResponse>(session, path, { method: 'POST', body }),
    retry: false,
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!canWrite || !draft.trim() || send.isPending) return;
    clientId.current ||= crypto.randomUUID();
    send.mutate(
      { content: draft.trim(), client_message_id: clientId.current },
      {
        onSuccess: () => {
          clientId.current = '';
          setDraft('');
          void history.refetch();
        },
        onError: (err) => {
          if (err instanceof ApiClientError && [401, 403].includes(err.status)) onDenied();
        },
      },
    );
  }
  return (
    <section className={styles.panel}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="[overflow-wrap:anywhere]">
          {ticket.code} · {ticket.subject}
        </h2>
        <Button
          size="sm"
          variant="secondary"
          aria-label={vi ? 'Tải lại' : 'Refresh'}
          isLoading={history.isFetching}
          onClick={() => void history.refetch()}
        >
          <RefreshCw size={14} />
        </Button>
      </div>
      <div className="my-4 grid max-h-[50dvh] gap-4 overflow-auto">
        {history.data?.length ? (
          history.data.map((message) => (
            <article key={message.id} className="text-sm">
              <p className={styles.muted}>
                {message.is_internal ? (vi ? 'Ghi chú' : 'Note') : message.sender_type} ·{' '}
                {new Date(message.created_at).toLocaleString(locale)}
              </p>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.content}</p>
            </article>
          ))
        ) : (
          <ListStatus loading={history.isPending} failed={history.isError} />
        )}
      </div>
      {canWrite && (
        <form className="grid justify-items-start gap-3" onSubmit={submit}>
          <label className={styles.field + ' w-full'}>
            {vi ? 'Trả lời khách hàng' : 'Reply to customer'}
            <textarea
              name="reply"
              value={draft}
              required
              maxLength={10000}
              disabled={send.isPending}
              onChange={(e) => {
                setDraft(e.target.value);
                clientId.current = '';
                send.reset();
              }}
            />
          </label>
          {send.isError && (
            <ErrorBanner
              message={vi ? 'Không thể gửi. Vui lòng thử lại.' : 'Could not send. Please retry.'}
            />
          )}
          <Button
            type="submit"
            leftIcon={<Send size={14} />}
            isLoading={send.isPending}
            disabled={!draft.trim() || !history.isSuccess}
          >
            {vi ? 'Gửi trả lời' : 'Send reply'}
          </Button>
        </form>
      )}
    </section>
  );
}
