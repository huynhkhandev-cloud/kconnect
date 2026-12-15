import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db
    .collection('tickets')
    .createIndex(
      { deleted_at: 1, created_at: -1, team_id: 1, channel_id: 1 },
      { name: 'idx_tickets_reporting_created' },
    );
  await db
    .collection('tickets')
    .createIndex(
      { deleted_at: 1, resolved_at: -1, team_id: 1, channel_id: 1 },
      { name: 'idx_tickets_reporting_resolved' },
    );
  await db
    .collection('csat_responses')
    .createIndex(
      { submitted_at: -1, team_id: 1 },
      { name: 'idx_csat_responses_submitted_at_team_id' },
    );
}

export async function down(db: Db): Promise<void> {
  for (const [collection, name] of [
    ['tickets', 'idx_tickets_reporting_created'],
    ['tickets', 'idx_tickets_reporting_resolved'],
    ['csat_responses', 'idx_csat_responses_submitted_at_team_id'],
  ] as const) {
    try {
      await db.collection(collection).dropIndex(name);
    } catch {
      // ignore missing index
    }
  }
}
