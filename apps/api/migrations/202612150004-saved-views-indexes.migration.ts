import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db
    .collection('saved_views')
    .createIndex({ scope: 1, owner_id: 1, position: 1 }, { name: 'idx_saved_views_scope_owner' });
  await db
    .collection('saved_views')
    .createIndex({ scope: 1, team_id: 1, position: 1 }, { name: 'idx_saved_views_scope_team' });
}

export async function down(db: Db): Promise<void> {
  for (const name of ['idx_saved_views_scope_owner', 'idx_saved_views_scope_team'] as const) {
    try {
      await db.collection('saved_views').dropIndex(name);
    } catch {
      // Idempotent rollback
    }
  }
}
