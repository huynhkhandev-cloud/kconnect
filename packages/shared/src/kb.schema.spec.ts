import {
  kbArticleCreateSchema,
  kbCategoryCreateSchema,
  kbHelpfulVoteRequestSchema,
  kbPublicSuggestQuerySchema,
} from './kb.schema';

describe('kb.schema', () => {
  it('validates category and article payloads', () => {
    expect(
      kbCategoryCreateSchema.parse({
        name: 'Thanh toán & Hóa đơn',
        slug: 'billing-invoices',
        sort_order: 1,
      }).slug,
    ).toBe('billing-invoices');

    const article = kbArticleCreateSchema.parse({
      title: 'Cách xuất hóa đơn VAT',
      body_markdown: '# Hóa đơn\n\nVào mục cài đặt để tải hóa đơn.',
      status: 'published',
      locale: 'vi',
      tags: ['billing', 'vat'],
    });
    expect(article.status).toBe('published');
    expect(article.tags).toEqual(['billing', 'vat']);
  });

  it('rejects invalid slugs and short suggest queries', () => {
    expect(() => kbCategoryCreateSchema.parse({ name: 'Bad', slug: 'Invalid Slug!' })).toThrow();

    expect(() => kbPublicSuggestQuerySchema.parse({ q: 'a' })).toThrow();
    expect(kbHelpfulVoteRequestSchema.parse({ helpful: true }).helpful).toBe(true);
  });
});
