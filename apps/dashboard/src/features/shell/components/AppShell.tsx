'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { Permission, UserAvailability } from '@kconnect/shared';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  Activity,
  BarChart3,
  Inbox,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge, Button, Skeleton, useToastContext } from '@/components/ui';
import { LanguageToggle } from '@/components/ui/LanguageToggle';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { authApi } from '@/features/auth/api/auth.api';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { PlatformNotices } from './PlatformNotices';
import { BillingStatusBanner } from '@/features/billing/components/BillingStatusBanner';
import { NotificationBell } from '@/features/tickets/components/NotificationBell';
import { WorkspaceSwitcher } from '@/features/workspaces/components/WorkspaceSwitcher';
import { useQueryClient } from '@tanstack/react-query';
import { disconnectAgentSocket } from '@/lib/socket/socket.client';
import { getAccessToken } from '@/lib/http/auth-token.store';
import { cn } from '@/lib/utils/cn.util';

export interface NavItemConfig {
  href: string;
  labelKey: 'inbox' | 'contacts' | 'live' | 'reports' | 'settings';
  icon: typeof Inbox;
  requiredPermissions?: Permission[];
}

export const NAV_ITEMS: NavItemConfig[] = [
  { href: '/inbox', labelKey: 'inbox', icon: Inbox },
  { href: '/contacts', labelKey: 'contacts', icon: Users, requiredPermissions: ['contacts:read'] },
  { href: '/live', labelKey: 'live', icon: Activity, requiredPermissions: ['reports:read'] },
  {
    href: '/reports',
    labelKey: 'reports',
    icon: BarChart3,
    requiredPermissions: ['reports:read', 'reports:read_team'],
  },
  {
    href: '/settings',
    labelKey: 'settings',
    icon: Settings,
    requiredPermissions: ['settings:read', 'settings:write', 'users:manage'],
  },
];

export function filterVisibleNavItems(permissions: Permission[]): NavItemConfig[] {
  return NAV_ITEMS.filter((item) => {
    if (!item.requiredPermissions || item.requiredPermissions.length === 0) {
      return true;
    }
    return item.requiredPermissions.some((perm) => permissions.includes(perm));
  });
}

const PRESENCE_DOT_COLORS: Record<UserAvailability, string> = {
  online: 'bg-[var(--color-presence-online)]',
  busy: 'bg-[var(--color-presence-busy)]',
  offline: 'bg-[var(--color-presence-offline)]',
};

export function AppShell({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const tNav = useTranslations('nav');
  const tPresence = useTranslations('presence');
  const tRoles = useTranslations('roles');
  const tWorkspace = useTranslations('workspace');
  const pathname = usePathname();
  const router = useRouter();
  const { pushToast } = useToastContext();

  const user = useAuthStore((state) => state.user);
  const permissions = useAuthStore((state) => state.permissions);
  const isHydrated = useAuthStore((state) => state.isHydrated);
  const setSession = useAuthStore((state) => state.setSession);
  const updateAvailability = useAuthStore((state) => state.updateAvailability);
  const clearSession = useAuthStore((state) => state.clearSession);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    let active = true;
    async function hydrate() {
      if (user && getAccessToken()) {
        return;
      }
      try {
        if (!getAccessToken()) {
          await authApi.refresh();
        }
        const me = await authApi.getMe();
        if (active) {
          setSession(me.user, me.permissions);
        }
      } catch {
        if (active) {
          clearSession();
          router.replace('/login?reason=expired');
        }
      }
    }
    void hydrate();
    return () => {
      active = false;
    };
  }, [user, setSession, clearSession, router]);

  const handleAvailabilityChange = async (next: UserAvailability) => {
    if (!user || user.availability === next) {
      return;
    }
    const previous = user.availability;
    updateAvailability(next);
    try {
      await authApi.updateAvailability(next);
    } catch {
      updateAvailability(previous);
      pushToast({
        tone: 'danger',
        title: tPresence('label'),
        description: tWorkspace('retry'),
      });
    }
  };

  const handleSignOut = async () => {
    await authApi.logout();
    disconnectAgentSocket();
    queryClient.clear();
    clearSession();
    router.replace('/login');
  };

  const visibleNavItems = filterVisibleNavItems(permissions);

  const renderNavLinks = (onNavigate?: () => void) => (
    <nav aria-label="Primary navigation" className="flex flex-col gap-1 px-2">
      {visibleNavItems.map((item) => {
        const Icon = item.icon;
        const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'flex items-center gap-3 rounded-[var(--radius-md)] px-3 py-2 text-sm font-medium transition-colors duration-[var(--duration-fast)]',
              isActive
                ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]'
                : 'text-[var(--color-ink-secondary)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-ink)]',
            )}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{tNav(item.labelKey)}</span>
          </Link>
        );
      })}
      {user?.platform_role && user.two_factor_enabled && (
        <Link
          href="/admin"
          onClick={onNavigate}
          className="flex items-center gap-3 rounded-[var(--radius-md)] px-3 py-2 text-sm font-medium text-[var(--color-ink-secondary)] hover:bg-[var(--color-surface-subtle)]"
        >
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          {tNav('platform')}
        </Link>
      )}
    </nav>
  );

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[var(--color-canvas)] text-[var(--color-ink)]">
      {/* Desktop navigation rail */}
      <aside className="hidden md:flex md:w-60 md:flex-col md:shrink-0 border-r border-[var(--color-border)] bg-[var(--color-rail)]">
        <div className="h-14 flex items-center gap-2.5 px-4 border-b border-[var(--color-border)]">
          <div className="h-7 w-7 rounded-[var(--radius-sm)] bg-[var(--color-accent)] text-[var(--color-ink-inverse)] flex items-center justify-center font-mono text-xs font-bold">
            KC
          </div>
          <span className="font-semibold tracking-tight text-[var(--color-ink)]">KConnect</span>
        </div>

        <WorkspaceSwitcher />

        <div className="flex-1 py-4 overflow-y-auto">
          {!isHydrated ? (
            <div className="space-y-2 px-3">
              <Skeleton className="h-9" />
              <Skeleton className="h-9" />
              <Skeleton className="h-9" />
            </div>
          ) : (
            renderNavLinks()
          )}
        </div>

        {user && (
          <div className="border-t border-[var(--color-border)] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{user.full_name}</p>
                <p className="text-xs text-[var(--color-ink-muted)] truncate">
                  {tRoles(user.role)}
                </p>
              </div>
              <Badge tone="neutral">{user.role}</Badge>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleSignOut}
              leftIcon={<LogOut className="h-3.5 w-3.5" />}
              className="w-full justify-start"
            >
              {tNav('signOut')}
            </Button>
          </div>
        )}
      </aside>

      {/* Main workspace column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 shrink-0 flex items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-3 sm:px-5">
          <div className="flex items-center gap-2 min-w-0">
            <Button
              variant="ghost"
              size="sm"
              className="md:hidden"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? tNav('closeMenu') : tNav('openMenu')}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Menu className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
            <span className="hidden sm:inline md:hidden font-semibold tracking-tight text-sm truncate">
              KConnect
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {user && (
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <button
                    type="button"
                    aria-label={tPresence('label')}
                    title={tPresence(user.availability)}
                    className="inline-flex h-8 items-center gap-2 rounded-[var(--radius-full)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-border-strong)] cursor-pointer"
                  >
                    <span
                      className={cn('h-2 w-2 rounded-full', PRESENCE_DOT_COLORS[user.availability])}
                      aria-hidden="true"
                    />
                    <span className="hidden sm:inline">{tPresence(user.availability)}</span>
                  </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    align="end"
                    sideOffset={6}
                    className="z-50 min-w-40 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-1 shadow-[var(--shadow-md)]"
                  >
                    {(['online', 'busy', 'offline'] as const).map((status) => (
                      <DropdownMenu.Item
                        key={status}
                        onSelect={() => {
                          void handleAvailabilityChange(status);
                        }}
                        className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-sm text-[var(--color-ink)] outline-none data-[highlighted]:bg-[var(--color-surface-subtle)]"
                      >
                        <span
                          className={cn('h-2 w-2 rounded-full', PRESENCE_DOT_COLORS[status])}
                          aria-hidden="true"
                        />
                        <span>{tPresence(status)}</span>
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}

            <NotificationBell />

            <LanguageToggle />
            <ThemeToggle />
          </div>
        </header>

        {/* Mobile navigation drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-b border-[var(--color-border)] bg-[var(--color-rail)] py-3 space-y-3">
            <WorkspaceSwitcher />
            {renderNavLinks(() => setMobileMenuOpen(false))}
            {user && (
              <div className="border-t border-[var(--color-border)] pt-3 px-4 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{user.full_name}</p>
                  <p className="text-xs text-[var(--color-ink-muted)]">{tRoles(user.role)}</p>
                </div>
                <Button variant="secondary" size="sm" onClick={handleSignOut}>
                  {tNav('signOut')}
                </Button>
              </div>
            )}
          </div>
        )}

        <PlatformNotices />
        <BillingStatusBanner />

        <main className="flex-1 p-4 sm:p-6 min-w-0">
          {user && isHydrated ? children : <Skeleton className="h-24" />}
        </main>
      </div>
    </div>
  );
}
