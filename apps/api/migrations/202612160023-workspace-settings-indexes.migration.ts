import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  const active = { deleted_at: null };
  await db
    .collection('tags')
    .createIndex(
      { workspace_id: 1, slug: 1 },
      { name: 'uq_ws_tags_slug', unique: true, partialFilterExpression: active },
    );
  await db
    .collection('categories')
    .createIndex(
      { workspace_id: 1, parent_id: 1, slug: 1 },
      { name: 'uq_ws_categories_parent_id_slug', unique: true, partialFilterExpression: active },
    );
  await db.collection('custom_field_definitions').createIndex(
    { workspace_id: 1, entity: 1, key: 1 },
    {
      name: 'uq_ws_custom_field_definitions_entity_key',
      unique: true,
      partialFilterExpression: active,
    },
  );
  await db
    .collection('canned_responses')
    .createIndex(
      { workspace_id: 1, scope: 1, owner_key: 1, shortcut: 1 },
      { name: 'uq_ws_canned_responses_scope_owner_shortcut', unique: true },
    );
  await db
    .collection('saved_views')
    .createIndex(
      { workspace_id: 1, scope: 1, owner_id: 1, position: 1 },
      { name: 'idx_ws_saved_views_scope_owner' },
    );
  await db
    .collection('saved_views')
    .createIndex(
      { workspace_id: 1, scope: 1, team_id: 1, position: 1 },
      { name: 'idx_ws_saved_views_scope_team' },
    );
  for (const [name, index] of [
    ['tags', 'uq_tags_slug'],
    ['categories', 'uq_categories_parent_id_slug'],
    ['custom_field_definitions', 'uq_custom_field_definitions_entity_key'],
    ['canned_responses', 'uq_canned_responses_scope_owner_shortcut'],
  ] as const) {
    const collection = db.collection(name);
    if (await collection.indexExists(index)) await collection.dropIndex(index);
  }
}

export async function down(_db: Db): Promise<void> {
  // Shortcuts, slugs and keys can be shared by different workspaces after migration.
}
