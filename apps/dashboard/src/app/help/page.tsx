import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { KbArticleDto, KbCategoryDto } from '@kconnect/shared';
import { getPublicApiBaseUrl, withHelpChannel } from '@/features/kb/api/kb.api';

export const metadata: Metadata = {
  title: 'Help Center | KConnect',
  description: 'Search help articles, guides, and frequently asked questions.',
};

async function fetchJson<T>(url: string, fallback: T): Promise<T> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return fallback;
    const body = (await res.json()) as { success?: boolean; data?: T };
    return body.success && body.data !== undefined ? body.data : fallback;
  } catch {
    return fallback;
  }
}

async function HelpCenterContent({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; category?: string; channel_token?: string }>;
}) {
  const params = await searchParams;
  const q = params.q?.trim() ?? '';
  const categorySlug = params.category?.trim() ?? '';
  const token = params.channel_token;
  const helpUrl = (url: string) => withHelpChannel(url, token);
  const apiBase = getPublicApiBaseUrl();

  const qs = new URLSearchParams();
  if (q) qs.set('q', q);
  if (categorySlug) qs.set('category_slug', categorySlug);
  qs.set('limit', '50');

  const [categories, articles] = await Promise.all([
    fetchJson<KbCategoryDto[]>(helpUrl(`${apiBase}/api/v1/kb/public/categories`), []),
    fetchJson<KbArticleDto[]>(helpUrl(`${apiBase}/api/v1/kb/public/articles?${qs.toString()}`), []),
  ]);

  return (
    <>
      <header className="border-b border-[var(--color-border)] bg-[var(--color-surface)]">
        <div className="mx-auto max-w-4xl px-4 py-8 space-y-4">
          <div className="flex items-center justify-between">
            <Link href={helpUrl('/help')} className="text-lg font-bold tracking-tight">
              KConnect Help Center
            </Link>
            <Link
              href="/login"
              className="text-xs font-medium text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
            >
              Agent Sign In
            </Link>
          </div>
          <form method="GET" action="/help" className="flex gap-2">
            {token && <input type="hidden" name="channel_token" value={token} />}
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Search help articles…"
              aria-label="Search help articles"
              className="h-10 flex-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 text-sm"
            />
            <button
              type="submit"
              className="h-10 rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-ink-inverse)] cursor-pointer"
            >
              Search
            </button>
          </form>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 space-y-6">
        {categories.length > 0 && (
          <nav aria-label="Help categories" className="flex flex-wrap gap-2">
            <Link
              href={helpUrl('/help')}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${
                !categorySlug
                  ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]'
                  : 'border-[var(--color-border)] text-[var(--color-ink-secondary)]'
              }`}
            >
              All Topics
            </Link>
            {categories.map((cat) => (
              <Link
                key={cat.id}
                href={helpUrl(`/help?category=${encodeURIComponent(cat.slug)}`)}
                className={`rounded-full border px-3 py-1 text-xs font-medium ${
                  categorySlug === cat.slug
                    ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]'
                    : 'border-[var(--color-border)] text-[var(--color-ink-secondary)]'
                }`}
              >
                {cat.name}
              </Link>
            ))}
          </nav>
        )}

        {articles.length === 0 ? (
          <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-8 text-center">
            <p className="text-sm font-medium text-[var(--color-ink)]">
              No published articles found.
            </p>
            <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
              Try a different keyword or browse all topics.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {articles.map((article) => (
              <Link
                key={article.id}
                href={helpUrl(`/help/${encodeURIComponent(article.slug)}`)}
                className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5 transition-colors hover:border-[var(--color-accent)]"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--color-ink-muted)]">
                  <span>{article.category_name ?? 'General'}</span>
                  <span>{article.locale.toUpperCase()}</span>
                </div>
                <h2 className="text-base font-semibold text-[var(--color-ink)]">{article.title}</h2>
                <p className="text-xs leading-5 text-[var(--color-ink-muted)] line-clamp-3">
                  {article.excerpt}
                </p>
              </Link>
            ))}
          </div>
        )}
      </main>
    </>
  );
}

export default function PublicHelpPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; category?: string; channel_token?: string }>;
}) {
  return (
    <div className="min-h-screen bg-[var(--color-canvas)] text-[var(--color-ink)]">
      <Suspense
        fallback={<div className="mx-auto max-w-4xl px-4 py-8 text-sm">Loading Help Center…</div>}
      >
        <HelpCenterContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
