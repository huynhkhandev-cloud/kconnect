import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db.collection('categories').createIndex(
    { parent_id: 1, slug: 1 },
    {
      name: 'uq_categories_parent_id_slug',
      unique: true,
      partialFilterExpression: { deleted_at: null },
    },
  );
  await db
    .collection('categories')
    .createIndex({ parent_id: 1, position: 1 }, { name: 'idx_categories_parent_id' });

  await db.collection('tags').createIndex(
    { slug: 1 },
    {
      name: 'uq_tags_slug',
      unique: true,
      partialFilterExpression: { deleted_at: null },
    },
  );

  await db.collection('custom_field_definitions').createIndex(
    { entity: 1, key: 1 },
    {
      name: 'uq_custom_field_definitions_entity_key',
      unique: true,
      partialFilterExpression: { deleted_at: null },
    },
  );

  await db.collection('app_settings').createIndex(
    { key: 1 },
    {
      name: 'uq_app_settings_key',
      unique: true,
    },
  );
}

export async function down(db: Db): Promise<void> {
  for (const [collection, name] of [
    ['categories', 'uq_categories_parent_id_slug'],
    ['categories', 'idx_categories_parent_id'],
    ['tags', 'uq_tags_slug'],
    ['custom_field_definitions', 'uq_custom_field_definitions_entity_key'],
    ['app_settings', 'uq_app_settings_key'],
  ] as const) {
    try {
      await db.collection(collection).dropIndex(name);
    } catch {
      // Idempotent rollback
    }
  }
}
