import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { policies } from '@/features/legal/policy-links';
import { policyContent } from '@/features/legal/policy-content';

export const dynamicParams = false;

export function generateStaticParams() {
  return ['vi', 'en'].flatMap((locale) => policies.map(({ slug }) => ({ locale, policy: slug })));
}

type Props = PageProps<'/legal/[locale]/[policy]'>;

async function readPolicy(params: Props['params']) {
  const { locale, policy } = await params;
  const item = policies.find(({ slug }) => slug === policy);
  if (!item || (locale !== 'vi' && locale !== 'en')) notFound();
  return { locale, item, title: item[locale] } as const;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { title, item, locale } = await readPolicy(params);
  return {
    title: title + ' | KConnect',
    description: policyContent[locale][item.slug][0]?.text,
    robots: { index: false },
  };
}

export default async function PolicyPage({ params }: Props) {
  const { locale, title, item } = await readPolicy(params);
  const vi = locale === 'vi';
  const alternate = vi ? 'en' : 'vi';
  return (
    <main lang={locale} className="min-h-screen bg-[var(--color-surface)] text-[var(--color-ink)]">
      <header className="border-b border-[var(--color-border)]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-5 sm:px-8">
          <span className="text-lg font-semibold tracking-tight">KConnect</span>
          <Link
            href={`/legal/${alternate}/${item.slug}`}
            hrefLang={alternate}
            lang={alternate}
            className="text-sm font-medium text-[var(--color-accent-ink)] underline underline-offset-4"
          >
            {vi ? 'English' : 'Tiếng Việt'}
          </Link>
        </div>
      </header>
      <div className="mx-auto grid max-w-5xl gap-8 px-5 py-6 sm:px-8 sm:py-12 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-12">
        <nav
          aria-label={vi ? 'Chính sách KConnect' : 'KConnect policies'}
          className="flex flex-wrap content-start gap-x-5 gap-y-3 text-sm leading-6 md:flex-col"
        >
          {policies.map((policy) => (
            <Link
              key={policy.slug}
              href={`/legal/${locale}/${policy.slug}`}
              aria-current={item.slug === policy.slug ? 'page' : undefined}
              className="text-[var(--color-ink-secondary)] hover:underline underline-offset-4 aria-[current=page]:font-semibold aria-[current=page]:text-[var(--color-accent-ink)] aria-[current=page]:underline"
            >
              {policy[locale]}
            </Link>
          ))}
        </nav>
        <article className="max-w-prose space-y-7 pb-12">
          <header className="space-y-3">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
            <p className="text-sm text-[var(--color-ink-secondary)]">
              {vi ? 'Bản dự thảo chờ phê duyệt' : 'Draft pending approval'} ·{' '}
              <time dateTime="2026-12-16">{vi ? '16/12/2026' : '16 December 2026'}</time>
            </p>
          </header>
          {policyContent[locale][item.slug].map(({ heading, text }) => (
            <section key={heading} className="space-y-2">
              <h2 className="text-lg font-semibold">{heading}</h2>
              <p className="leading-7 text-[var(--color-ink-secondary)]">{text}</p>
            </section>
          ))}
        </article>
      </div>
    </main>
  );
}
