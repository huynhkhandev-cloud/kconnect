import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db
    .collection('ticket_suggestions')
    .createIndex({ ticket_id: 1 }, { name: 'uq_ticket_suggestions_ticket_id', unique: true });
}

export async function down(db: Db): Promise<void> {
  try {
    await db.collection('ticket_suggestions').dropIndex('uq_ticket_suggestions_ticket_id');
  } catch {
    // ignore missing index
  }
}
