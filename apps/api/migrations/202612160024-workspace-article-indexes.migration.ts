import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  for (const name of ['articles', 'article_categories']) {
    const collection = db.collection(name);
    await collection.createIndex(
      { workspace_id: 1, slug: 1 },
      { unique: true, name: 'uq_ws_' + name + '_slug' },
    );
    // Legacy Help Center routes still resolve slugs without a workspace.
    await collection.createIndex({ slug: 1 }, { name: 'idx_' + name + '_slug' });
    const legacy = 'uq_' + name + '_slug';
    if (await collection.indexExists(legacy)) await collection.dropIndex(legacy);
  }
}

export async function down(_db: Db): Promise<void> {
  // Slugs can be reused across workspaces after migration.
}
