import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db
    .collection('csat_responses')
    .createIndex({ ticket_id: 1 }, { name: 'uq_csat_responses_ticket_id', unique: true });
  await db
    .collection('csat_responses')
    .createIndex(
      { agent_id: 1, submitted_at: -1 },
      { name: 'idx_csat_responses_agent_id_submitted_at' },
    );
  await db
    .collection('csat_responses')
    .createIndex(
      { team_id: 1, submitted_at: -1 },
      { name: 'idx_csat_responses_team_id_submitted_at' },
    );
}

export async function down(db: Db): Promise<void> {
  for (const name of [
    'uq_csat_responses_ticket_id',
    'idx_csat_responses_agent_id_submitted_at',
    'idx_csat_responses_team_id_submitted_at',
  ]) {
    try {
      await db.collection('csat_responses').dropIndex(name);
    } catch {
      // ignore missing index
    }
  }
}
