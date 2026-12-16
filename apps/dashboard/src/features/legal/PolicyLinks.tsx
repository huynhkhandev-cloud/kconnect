'use client';

import Link from 'next/link';
import { useLocale } from 'next-intl';
import { policies } from './policy-links';

export function PolicyLinks() {
  const locale = useLocale() === 'en' ? 'en' : 'vi';
  return (
    <nav
      aria-label={locale === 'vi' ? 'Chính sách KConnect' : 'KConnect policies'}
      className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-6 text-[var(--color-accent-ink)]"
    >
      {policies.map((policy) => (
        <Link
          key={policy.slug}
          href={`/legal/${locale}/${policy.slug}`}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-4"
        >
          {policy[locale]}
          <span className="sr-only">
            {locale === 'vi' ? ' (mở thẻ mới)' : ' (opens in a new tab)'}
          </span>
        </Link>
      ))}
    </nav>
  );
}
