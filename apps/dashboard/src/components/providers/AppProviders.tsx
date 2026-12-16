'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { SupportedLocale } from '@kconnect/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { useRouter } from 'next/navigation';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/lib/http/api.client';
import { LOCALE_COOKIE_NAME, MESSAGES } from '@/lib/i18n/messages.constants';
import { makeQueryClient } from '@/lib/query/query.client';
import { disconnectAgentSocket } from '@/lib/socket/socket.client';
import { applyTheme, resolveInitialTheme, type ThemeMode } from '@/lib/utils/theme.util';

interface PreferencesContextValue {
  locale: SupportedLocale;
  setLocale: (locale: SupportedLocale) => void;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function readInitialLocale(fallback: SupportedLocale): SupportedLocale {
  if (typeof document === 'undefined') {
    return fallback;
  }
  const match = document.cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${LOCALE_COOKIE_NAME}=`));
  const value = match?.split('=')[1];
  return value === 'en' || value === 'vi' ? value : fallback;
}

export function AppProviders({
  initialLocale,
  children,
}: {
  initialLocale?: SupportedLocale;
  children: ReactNode;
}) {
  const router = useRouter();
  const clearSession = useAuthStore((state) => state.clearSession);

  const defaultLocale: SupportedLocale =
    initialLocale ?? (process.env.NEXT_PUBLIC_DEFAULT_LOCALE === 'en' ? 'en' : 'vi');

  const [queryClient] = useState(() => makeQueryClient());
  const [locale, setLocaleState] = useState<SupportedLocale>(
    () => initialLocale ?? readInitialLocale(defaultLocale),
  );
  const [theme, setThemeState] = useState<ThemeMode>(() => resolveInitialTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  useEffect(() => {
    apiClient.setOnSessionInvalidated((reason) => {
      disconnectAgentSocket();
      queryClient.clear();
      if (reason === 'session_changed') {
        window.location.replace('/inbox');
        return;
      }
      clearSession();
      const query =
        reason === 'refresh_token_reused' ? '?reason=session_revoked' : '?reason=expired';
      router.replace(`/login${query}`);
    });
    return () => {
      apiClient.setOnSessionInvalidated(null);
    };
  }, [clearSession, queryClient, router]);

  const setLocale = useCallback((next: SupportedLocale) => {
    setLocaleState(next);
    if (typeof document !== 'undefined') {
      document.cookie = `${LOCALE_COOKIE_NAME}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    }
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <PreferencesContext value={{ locale, setLocale, theme, setTheme, toggleTheme }}>
        <NextIntlClientProvider
          locale={locale}
          messages={MESSAGES[locale]}
          timeZone="Asia/Ho_Chi_Minh"
        >
          <TooltipProvider>
            <ToastProvider>{children}</ToastProvider>
          </TooltipProvider>
        </NextIntlClientProvider>
      </PreferencesContext>
    </QueryClientProvider>
  );
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error('usePreferences must be used inside AppProviders');
  }
  return ctx;
}
