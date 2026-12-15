import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db
    .collection('article_categories')
    .createIndex({ slug: 1 }, { name: 'uq_article_categories_slug', unique: true });

  const articles = db.collection('articles');
  await articles.createIndex({ slug: 1 }, { name: 'uq_articles_slug', unique: true });
  await articles.createIndex(
    { status: 1, category_id: 1, updated_at: -1 },
    { name: 'idx_articles_status_category_updated' },
  );
  await articles.createIndex(
    { title: 'text', excerpt: 'text', body_markdown: 'text' },
    { name: 'idx_articles_fulltext' },
  );
}

export async function down(db: Db): Promise<void> {
  for (const [col, name] of [
    ['article_categories', 'uq_article_categories_slug'],
    ['articles', 'uq_articles_slug'],
    ['articles', 'idx_articles_status_category_updated'],
    ['articles', 'idx_articles_fulltext'],
  ] as const) {
    try {
      await db.collection(col).dropIndex(name);
    } catch {
      // ignore missing index
    }
  }
}
