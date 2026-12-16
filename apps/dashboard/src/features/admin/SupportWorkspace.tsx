'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLocale } from 'next-intl';
import { Headset, LogOut, Timer } from 'lucide-react';
import { Button, Dialog, ErrorBanner } from '@/components/ui';
import { connectSupportSocket } from '@/lib/socket/socket.client';
import { ApiClientError } from '@/lib/http/api.client';
import { endSupport, extendSupport, type ActiveSupport } from './support.api';
import { SupportInbox } from './SupportInbox';
import styles from './admin.module.css';

const EntryContext = createContext<((active: ActiveSupport) => void) | null>(null);

export function useEnterSupport() {
  const enter = useContext(EntryContext);
  if (!enter) throw new Error('Support requires an admin session');
  return enter;
}

export function SupportWorkspace({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ActiveSupport | null>(null);
  const [expired, setExpired] = useState(false);
  const vi = useLocale() === 'vi';
  const exit = useCallback((invalid: boolean) => {
    setExpired(invalid);
    setActive(null);
  }, []);
  if (active)
    return (
      <SupportView
        key={active.session.id + ':' + active.session.version}
        active={active}
        onExtend={setActive}
        onExit={exit}
      />
    );
  return (
    <EntryContext.Provider value={setActive}>
      {expired && (
        <p className="p-3 text-center text-sm bg-amber-100 text-amber-950" role="status">
          {vi ? 'Phiên hỗ trợ đã kết thúc.' : 'Your support session has ended.'}
        </p>
      )}
      <div className={styles.console}>{children}</div>
    </EntryContext.Provider>
  );
}

type ViewProps = {
  active: ActiveSupport;
  onExtend: (active: ActiveSupport) => void;
  onExit: (invalid: boolean) => void;
};

function lostAccess(err: unknown) {
  return err instanceof ApiClientError && [401, 403].includes(err.status);
}

function SupportView({ active, onExtend, onExit }: ViewProps) {
  const vi = useLocale() === 'vi';
  const { session, workspaceName } = active;
  const elevated = session.mode === 'elevated' && !active.suspended;
  const mode = elevated ? (vi ? 'Được sửa' : 'Elevated') : vi ? 'Chỉ đọc' : 'Read only';
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState<'extend' | 'exit' | null>(null);
  const [error, setError] = useState('');
  const renewalKey = useRef('');
  const mounted = useRef(false);
  // Do not mix support data with the agent's inbox or the platform cache.
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: 0 } },
        queryCache: new QueryCache({
          onError: (err) => {
            if (lostAccess(err)) onExit(true);
          },
        }),
      }),
  );
  const until = Date.parse(session.expires_at);
  const [now, setNow] = useState(Date.now);
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  useEffect(() => {
    mounted.current = true;
    function tick() {
      const time = Date.now();
      if (time >= until) onExit(true);
      else setNow(time);
    }
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      client.clear();
    };
  }, [client, until, onExit]);

  useEffect(() => {
    const socket = connectSupportSocket(session.access_token);
    socket.on('support.inbox_changed', () => {
      void client.invalidateQueries({
        queryKey: ['support'],
        predicate: (query) => String(query.queryKey[1]).startsWith('/tickets'),
      });
    });
    socket.on('session.revoked', () => onExit(true));
    socket.on('connect_error', (err) => {
      if (['forbidden', 'unauthenticated', 'token_expired'].includes(err.message)) onExit(true);
    });
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [client, session.access_token, onExit]);

  async function change(operation: 'extend' | 'exit') {
    if (pending) return;
    setPending(operation);
    setError('');
    try {
      if (operation === 'exit') {
        await endSupport(active);
        if (mounted.current) onExit(false);
      } else {
        renewalKey.current ||= crypto.randomUUID();
        const renewed = await extendSupport(active, renewalKey.current);
        if (mounted.current) onExtend({ ...active, session: renewed });
      }
    } catch (err) {
      if (!mounted.current) return;
      if (lostAccess(err) || (err instanceof ApiClientError && err.status === 409)) {
        onExit(true);
        return;
      }
      setConfirm(false);
      setError(
        vi
          ? 'Không thể cập nhật phiên. Vui lòng thử lại.'
          : 'Could not update the session. Please retry.',
      );
      setPending(null);
    }
  }
  return (
    <div
      className={styles.console}
      style={{
        background: elevated
          ? 'color-mix(in srgb, var(--color-canvas), #f59e0b 8%)'
          : 'color-mix(in srgb, var(--color-canvas), #0284c7 6%)',
      }}
    >
      <header
        className={
          'sticky top-0 z-30 border-b shadow-sm ' +
          (elevated
            ? 'bg-amber-100 border-amber-300 text-amber-950'
            : 'bg-sky-100 border-sky-300 text-sky-950')
        }
      >
        <div className={styles.width}>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3 text-sm">
            <strong className="flex items-center gap-2">
              <Headset size={18} />
              {vi ? 'Chế độ hỗ trợ' : 'Support mode'}
            </strong>
            <span className="truncate font-medium" title={workspaceName}>
              {workspaceName}
            </span>
            <span className="font-semibold">{mode}</span>
            <span className="flex items-center gap-1.5 sm:ml-auto">
              <Timer size={16} />
              {vi ? 'Còn' : 'Ends in'}{' '}
              <span role="timer" className="font-mono">
                {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
              </span>
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={!!pending}
                onClick={() => setConfirm(true)}
              >
                {vi ? 'Gia hạn' : 'Extend'}
              </Button>
              <Button
                size="sm"
                disabled={!!pending}
                isLoading={pending === 'exit'}
                leftIcon={<LogOut size={14} />}
                onClick={() => void change('exit')}
              >
                {vi ? 'Thoát' : 'Exit'}
              </Button>
            </div>
          </div>
          {error && <ErrorBanner message={error} />}
        </div>
      </header>
      <main className={styles.width}>
        <QueryClientProvider client={client}>
          {seconds > 0 && (
            <SupportInbox session={session} canWrite={elevated} onDenied={() => onExit(true)} />
          )}
        </QueryClientProvider>
      </main>
      <Dialog
        open={confirm}
        onOpenChange={(open) => {
          if (!pending) setConfirm(open);
        }}
        title={vi ? 'Gia hạn phiên hỗ trợ?' : 'Extend support session?'}
        description={workspaceName + ' · ' + mode}
      >
        <p className="mb-4 text-sm [overflow-wrap:anywhere]">{active.reason}</p>
        <Button isLoading={pending === 'extend'} onClick={() => void change('extend')}>
          {vi ? 'Xác nhận gia hạn' : 'Confirm extension'}
        </Button>
      </Dialog>
    </div>
  );
}
