import type { MetadataRoute } from 'next';
import type { KbArticleDto } from '@kconnect/shared';
import { getPublicApiBaseUrl } from '@/features/kb/api/kb.api';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  const entries: MetadataRoute.Sitemap = [
    {
      url: `${siteUrl}/help`,
      lastModified: new Date(),
      changeFrequency: 'daily',
      priority: 0.8,
    },
  ];

  try {
    const apiBase = getPublicApiBaseUrl();
    const res = await fetch(`${apiBase}/api/v1/kb/public/articles?limit=100`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const body = (await res.json()) as { success?: boolean; data?: KbArticleDto[] };
      if (body.success && Array.isArray(body.data)) {
        for (const article of body.data) {
          entries.push({
            url: `${siteUrl}/help/${encodeURIComponent(article.slug)}`,
            lastModified: new Date(article.updated_at),
            changeFrequency: 'weekly',
            priority: 0.7,
          });
        }
      }
    }
  } catch {
    // Gracefully return base sitemap if API is unavailable during build
  }

  return entries;
}
