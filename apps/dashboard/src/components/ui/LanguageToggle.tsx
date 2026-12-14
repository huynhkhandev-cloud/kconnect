'use client';

import type { SupportedLocale } from '@kconnect/shared';
import { Globe } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { usePreferences } from '@/components/providers/AppProviders';
import { Button } from './Button';

export function LanguageToggle({ className }: { className?: string }) {
  const t = useTranslations('language');
  const { locale, setLocale } = usePreferences();

  const nextLocale: SupportedLocale = locale === 'vi' ? 'en' : 'vi';

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => setLocale(nextLocale)}
      aria-label={`${t('label')}: ${nextLocale.toUpperCase()}`}
      className={className}
      leftIcon={<Globe className="h-3.5 w-3.5" />}
    >
      <span className="font-mono text-xs uppercase">{locale}</span>
    </Button>
  );
}
