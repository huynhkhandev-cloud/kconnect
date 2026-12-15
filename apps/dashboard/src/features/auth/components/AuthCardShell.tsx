'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { LanguageToggle } from '@/components/ui/LanguageToggle';
import { ThemeToggle } from '@/components/ui/ThemeToggle';

export function AuthCardShell({
  titleKey,
  descriptionKey,
  children,
}: {
  titleKey: 'loginTitle' | 'forgotTitle' | 'resetTitle' | 'inviteTitle' | 'signupTitle';
  descriptionKey:
    | 'loginDescription'
    | 'forgotDescription'
    | 'resetDescription'
    | 'inviteDescription'
    | 'signupDescription';
  children: ReactNode;
}) {
  const tBrand = useTranslations('brand');
  const tAuth = useTranslations('auth');

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[var(--color-canvas)]">
      {/* Editorial workbench left panel (desktop) */}
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between border-r border-[var(--color-border)] bg-[var(--color-rail)] p-10">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-[var(--radius-md)] bg-[var(--color-accent)] text-[var(--color-ink-inverse)] flex items-center justify-center font-mono text-sm font-bold shadow-[var(--shadow-xs)]">
            KC
          </div>
          <span className="text-lg font-semibold tracking-tight text-[var(--color-ink)]">
            {tBrand('name')}
          </span>
        </div>

        <div className="space-y-4 max-w-md">
          <p className="font-mono text-xs uppercase tracking-wider text-[var(--color-accent-ink)]">
            Support Workbench
          </p>
          <h2 className="text-2xl font-semibold tracking-tight leading-tight text-[var(--color-ink)]">
            {tBrand('tagline')}
          </h2>
          <p className="text-sm leading-relaxed text-[var(--color-ink-secondary)]">
            {tBrand('subtitle')}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-3 border-t border-[var(--color-border)] pt-6 text-xs">
          <div>
            <p className="font-mono font-semibold text-base tabular-nums text-[var(--color-ink)]">
              &lt; 2s
            </p>
            <p className="text-[var(--color-ink-muted)] mt-0.5">Realtime sync</p>
          </div>
          <div>
            <p className="font-mono font-semibold text-base tabular-nums text-[var(--color-ink)]">
              ASVS L2
            </p>
            <p className="text-[var(--color-ink-muted)] mt-0.5">Auth baseline</p>
          </div>
          <div>
            <p className="font-mono font-semibold text-base tabular-nums text-[var(--color-ink)]">
              VI / EN
            </p>
            <p className="text-[var(--color-ink-muted)] mt-0.5">Bilingual UI</p>
          </div>
        </div>
      </aside>

      {/* Main auth card column */}
      <main className="lg:col-span-7 flex flex-col justify-between p-4 sm:p-8">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 lg:invisible">
            <div className="h-7 w-7 rounded-[var(--radius-sm)] bg-[var(--color-accent)] text-[var(--color-ink-inverse)] flex items-center justify-center font-mono text-xs font-bold">
              KC
            </div>
            <span className="font-semibold tracking-tight text-sm">{tBrand('name')}</span>
          </div>
          <div className="flex items-center gap-1">
            <LanguageToggle />
            <ThemeToggle />
          </div>
        </div>

        <div className="mx-auto w-full max-w-md py-8">
          <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-6 sm:p-8 shadow-[var(--shadow-sm)]">
            <div className="mb-6 space-y-1.5">
              <h1 className="text-xl font-semibold tracking-tight text-[var(--color-ink)]">
                {tAuth(titleKey)}
              </h1>
              <p className="text-sm text-[var(--color-ink-muted)]">{tAuth(descriptionKey)}</p>
            </div>
            {children}
          </div>
        </div>

        <p className="text-center text-xs text-[var(--color-ink-muted)]">
          KConnect Customer Care Platform
        </p>
      </main>
    </div>
  );
}
