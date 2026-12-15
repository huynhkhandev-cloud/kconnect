import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db
    .collection('sla_policies')
    .createIndex({ is_active: 1, is_default: -1 }, { name: 'idx_sla_policies_is_active' });
}

export async function down(db: Db): Promise<void> {
  try {
    await db.collection('sla_policies').dropIndex('idx_sla_policies_is_active');
  } catch {
    // Idempotent rollback
  }
}
