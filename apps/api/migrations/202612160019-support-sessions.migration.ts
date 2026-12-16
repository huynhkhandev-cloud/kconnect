import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  const sessions = db.collection('support_sessions');
  await sessions.createIndex({ workspace_id: 1 });
  await sessions.createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 });
}

export async function down(db: Db): Promise<void> {
  const sessions = db.collection('support_sessions');
  for (const index of ['expires_at_1', 'workspace_id_1']) {
    try {
      await sessions.dropIndex(index);
    } catch (error) {
      if (error instanceof Error && 'code' in error && (error.code === 26 || error.code === 27))
        continue;
      throw error;
    }
  }
}
