import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { KbArticleDto } from '@kconnect/shared';
import { getPublicApiBaseUrl } from '@/features/kb/api/kb.api';
import { KbHelpfulFeedback } from '@/features/kb/components/KbHelpfulFeedback';
import { KbMarkdownView } from '@/features/kb/components/KbMarkdownView';

async function fetchPublicArticle(slug: string): Promise<KbArticleDto | null> {
  try {
    const apiBase = getPublicApiBaseUrl();
    const res = await fetch(`${apiBase}/api/v1/kb/public/articles/${encodeURIComponent(slug)}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { success?: boolean; data?: KbArticleDto };
    return body.success && body.data ? body.data : null;
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const article = await fetchPublicArticle(slug);
  if (!article) {
    return { title: 'Article Not Found | KConnect Help Center' };
  }
  return {
    title: `${article.title} | KConnect Help Center`,
    description: article.excerpt,
  };
}

async function ArticleBody({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const article = await fetchPublicArticle(slug);
  if (!article) {
    notFound();
  }

  const publicApiUrl = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(
    /\/+$/,
    '',
  );

  return (
    <>
      <header className="border-b border-[var(--color-border)] bg-[var(--color-surface)]">
        <div className="mx-auto max-w-3xl px-4 py-4 flex items-center justify-between">
          <Link
            href="/help"
            className="text-sm font-medium text-[var(--color-accent)] hover:underline"
          >
            ← Back to Help Center
          </Link>
          {article.category_name && (
            <span className="text-xs text-[var(--color-ink-muted)]">{article.category_name}</span>
          )}
        </div>
      </header>

      <article className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="text-2xl font-bold tracking-tight text-[var(--color-ink)]">
          {article.title}
        </h1>
        <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
          Updated {new Date(article.updated_at).toLocaleDateString()} · {article.view_count} views
        </p>

        <div className="mt-6">
          <KbMarkdownView markdown={article.body_markdown} />
        </div>

        <KbHelpfulFeedback
          slug={article.slug}
          initialYes={article.helpful_yes}
          initialNo={article.helpful_no}
          apiBaseUrl={publicApiUrl}
        />
      </article>
    </>
  );
}

export default function PublicHelpArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <div className="min-h-screen bg-[var(--color-canvas)] text-[var(--color-ink)]">
      <Suspense
        fallback={<div className="mx-auto max-w-3xl px-4 py-8 text-sm">Loading article…</div>}
      >
        <ArticleBody params={params} />
      </Suspense>
    </div>
  );
}
