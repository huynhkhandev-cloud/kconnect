import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db
    .collection('routing_rules')
    .createIndex({ is_active: 1, position: 1 }, { name: 'idx_routing_rules_is_active_position' });
}

export async function down(db: Db): Promise<void> {
  try {
    await db.collection('routing_rules').dropIndex('idx_routing_rules_is_active_position');
  } catch {
    // Idempotent rollback
  }
}
