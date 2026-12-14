'use client';

import { Moon, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { usePreferences } from '@/components/providers/AppProviders';
import { Button } from './Button';

export function ThemeToggle({ className }: { className?: string }) {
  const t = useTranslations('theme');
  const { theme, toggleTheme } = usePreferences();

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={toggleTheme}
      aria-label={t('toggle')}
      title={theme === 'light' ? t('dark') : t('light')}
      className={className}
    >
      {theme === 'light' ? (
        <Moon className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Sun className="h-4 w-4" aria-hidden="true" />
      )}
      <span className="sr-only">{t('toggle')}</span>
    </Button>
  );
}
