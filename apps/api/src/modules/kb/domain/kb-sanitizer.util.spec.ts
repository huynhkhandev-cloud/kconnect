import type { ArticleEntity } from './kb.entity';
import {
  buildKbExcerpt,
  sanitizeKbMarkdown,
  scoreKbRelevance,
  slugifyKbText,
} from './kb-sanitizer.util';

describe('kb-sanitizer.util', () => {
  it('strips script, iframe, inline handlers, and javascript: links', () => {
    const dirty = [
      '# Billing Guide',
      '<script>alert("xss")</script>',
      '<iframe src="https://evil.test"></iframe>',
      '<img src="x" onerror="alert(1)" />',
      'Click [here](javascript:alert(1)) or [safe](https://help.kconnect.test/vat).',
    ].join('\n');

    const clean = sanitizeKbMarkdown(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('onerror=');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('[safe](https://help.kconnect.test/vat)');
  });

  it('folds Vietnamese diacritics into clean slugs and builds concise excerpts', () => {
    expect(slugifyKbText('Hướng dẫn xuất hóa đơn VAT & Đổi mật khẩu')).toBe(
      'huong-dan-xuat-hoa-don-vat-doi-mat-khau',
    );
    expect(buildKbExcerpt('# Title\n\nFollow **step 1** at [Portal](https://example.com).')).toBe(
      'Title Follow step 1 at Portal.',
    );
  });

  it('ranks relevant articles ahead of unrelated ones', () => {
    const now = new Date();
    const billing: ArticleEntity = {
      id: '1',
      title: 'How to download VAT invoice and request refund',
      slug: 'vat-invoice-refund',
      excerpt: 'Download VAT invoices and request billing refunds.',
      bodyMarkdown: 'Open Billing settings to download your invoice.',
      categoryId: null,
      status: 'published',
      locale: 'en',
      tags: ['billing', 'invoice', 'refund'],
      authorId: null,
      viewCount: 0,
      helpfulYes: 0,
      helpfulNo: 0,
      publishedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    const password: ArticleEntity = {
      ...billing,
      id: '2',
      title: 'Reset your account password',
      slug: 'reset-password',
      excerpt: 'Use forgot password link on login.',
      bodyMarkdown: 'Reset password via email verification.',
      tags: ['auth', 'password'],
    };

    expect(scoreKbRelevance(billing, 'need refund for my invoice')).toBeGreaterThan(
      scoreKbRelevance(password, 'need refund for my invoice'),
    );
  });
});
