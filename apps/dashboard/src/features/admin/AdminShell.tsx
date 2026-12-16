'use client';

import { createContext, useContext, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  Boxes,
  ReceiptText,
  Settings2,
  Building2,
  Inbox,
  LayoutDashboard,
  LogOut,
  Search,
} from 'lucide-react';
import type { PlatformSummary } from '@kconnect/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Skeleton } from '@/components/ui';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { LanguageToggle } from '@/components/ui/LanguageToggle';
import { authApi } from '@/features/auth/api/auth.api';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { ApiClientError } from '@/lib/http/api.client';
import { disconnectAgentSocket } from '@/lib/socket/socket.client';
import { SupportWorkspace } from './SupportWorkspace';
import { getSummary } from './admin.api';
import styles from './admin.module.css';

const SummaryContext = createContext<PlatformSummary | null>(null);
export function usePlatformSummary() {
  const data = useContext(SummaryContext);
  if (!data) throw new Error('Platform summary requires an admin session');
  return data;
}

export function AdminShell({ children }: { children: ReactNode }) {
  const nav = useTranslations('nav');
  const t = useTranslations('admin');
  const path = usePathname();
  const router = useRouter();
  const client = useQueryClient();
  const userId = useAuthStore((state) => state.user?.id);
  const summary = useQuery({
    queryKey: ['admin', userId, 'summary'],
    queryFn: getSummary,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 300000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const data = summary.data;
  async function logout() {
    try {
      await authApi.logout();
    } finally {
      disconnectAgentSocket();
      client.clear();
      useAuthStore.getState().clearSession();
      router.replace('/login');
    }
  }

  if (summary.isError) {
    const denied =
      summary.error instanceof ApiClientError && [403, 404].includes(summary.error.status);
    return (
      <main className="mx-auto max-w-xl px-5 py-12">
        <h1 className="text-xl font-semibold">{nav('platform')}</h1>
        <p className="my-4" role="alert">
          {t(denied ? 'denied' : 'failed')}
        </p>
        <div className="flex items-center gap-5">
          <Link href="/inbox" className="underline">
            {nav('inbox')}
          </Link>
          {!denied && <Button onClick={() => void summary.refetch()}>{t('retry')}</Button>}
        </div>
      </main>
    );
  }
  if (!data)
    return (
      <main aria-busy="true" className="space-y-5 p-6">
        <Skeleton className="h-12" />
        <Skeleton className="h-44" />
      </main>
    );

  return (
    <SummaryContext.Provider value={data}>
      <SupportWorkspace key={userId}>
        <header className="sticky top-0 z-20 border-b border-[var(--color-border)] bg-[var(--color-surface)]">
          <div className={styles.width}>
            <div className="flex min-h-14 items-center justify-between gap-1">
              <div className="flex min-w-0 items-center gap-2">
                <Link
                  href="/admin/dashboard"
                  className="flex items-center gap-2"
                  aria-label="KConnect"
                >
                  <span className="grid h-7 w-7 place-items-center rounded-md bg-[var(--color-accent)] font-mono text-xs font-bold text-white">
                    KC
                  </span>
                  <span className="hidden font-semibold tracking-tight sm:block">KConnect</span>
                </Link>
                <span className="mx-1 hidden text-sm text-[var(--color-ink-muted)] lg:block">
                  {nav('platform')}
                </span>
                <Badge
                  tone={data.environment === 'production' ? 'warning' : 'info'}
                  className="max-w-28 overflow-hidden text-ellipsis uppercase"
                >
                  {data.environment}
                </Badge>
              </div>
              <div className="flex items-center">
                <span className="mr-3 hidden text-sm text-[var(--color-ink-secondary)] md:block">
                  {t(data.platform_role)}
                </span>
                <LanguageToggle className="px-2" />
                <ThemeToggle className="px-2" />
                <Button
                  size="sm"
                  variant="ghost"
                  className="px-2"
                  aria-label={nav('signOut')}
                  title={nav('signOut')}
                  onClick={() => void logout()}
                >
                  <LogOut size={16} />
                </Button>
              </div>
            </div>
            <nav aria-label={nav('platform')} className={styles.tabs}>
              <Link
                href="/admin/dashboard"
                aria-current={path === '/admin/dashboard' ? 'page' : undefined}
              >
                <LayoutDashboard />
                {t('dashboard')}
              </Link>
              <Link
                href="/admin/workspaces"
                aria-current={path.startsWith('/admin/workspaces') ? 'page' : undefined}
              >
                <Building2 />
                {t('workspaces')}
              </Link>
              <Link href="/admin/plans" aria-current={path === '/admin/plans' ? 'page' : undefined}>
                <Boxes />
                {t('catalog')}
              </Link>
              {data.platform_role !== 'support' && (
                <Link
                  href="/admin/billing"
                  aria-current={path === '/admin/billing' ? 'page' : undefined}
                >
                  <ReceiptText />
                  {t('billing')}
                </Link>
              )}
              <Link
                href="/admin/operations"
                aria-current={path === '/admin/operations' ? 'page' : undefined}
              >
                <Settings2 />
                {t('operations')}
              </Link>
              <Link
                href="/admin/search"
                aria-current={path === '/admin/search' ? 'page' : undefined}
              >
                <Search />
                {t('search')}
              </Link>
              <Link className="ml-auto" href="/inbox">
                <Inbox />
                {nav('inbox')}
              </Link>
            </nav>
          </div>
        </header>
        <main className={styles.width}>{children}</main>
      </SupportWorkspace>
    </SummaryContext.Provider>
  );
}
