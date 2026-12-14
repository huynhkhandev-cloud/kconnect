import type { Db } from 'mongodb';

async function ensureIndex(
  db: Db,
  collectionName: string,
  keys: Record<string, 1 | -1 | 'text'>,
  options: Record<string, unknown>,
): Promise<void> {
  await db.collection(collectionName).createIndex(keys, options);
}

/**
 * Adds indexes for tickets, ticket_activities, and ticket_messages collections
 * (docs/05-data-model.md §5).
 */
export async function up(db: Db): Promise<void> {
  // tickets
  await ensureIndex(db, 'tickets', { code: 1 }, { name: 'uq_tickets_code', unique: true });
  await ensureIndex(
    db,
    'tickets',
    { assignee_id: 1, status: 1, last_message_at: -1, _id: -1 },
    { name: 'idx_tickets_assignee_id_status_last_message_at' },
  );
  await ensureIndex(
    db,
    'tickets',
    { team_id: 1, status: 1, last_message_at: -1, _id: -1 },
    { name: 'idx_tickets_team_id_status_last_message_at' },
  );
  await ensureIndex(
    db,
    'tickets',
    { deleted_at: 1, last_message_at: -1, _id: -1 },
    { name: 'idx_tickets_deleted_at_last_message_at' },
  );
  await ensureIndex(
    db,
    'tickets',
    { deleted_at: 1, created_at: -1, _id: -1 },
    { name: 'idx_tickets_deleted_at_created_at' },
  );
  await ensureIndex(
    db,
    'tickets',
    { status: 1, queued_at: 1 },
    {
      name: 'idx_tickets_status_queued_at',
      partialFilterExpression: { queued_at: { $exists: true } },
    },
  );
  await ensureIndex(
    db,
    'tickets',
    { contact_id: 1, created_at: -1 },
    { name: 'idx_tickets_contact_id_created_at' },
  );
  await ensureIndex(
    db,
    'tickets',
    { 'sla.next_check_at': 1 },
    {
      name: 'idx_tickets_sla_next_check_at',
      partialFilterExpression: { status: { $in: ['new', 'open', 'pending'] } },
    },
  );
  await ensureIndex(
    db,
    'tickets',
    { category_id: 1, created_at: -1 },
    { name: 'idx_tickets_category_id_created_at' },
  );
  await ensureIndex(db, 'tickets', { tag_ids: 1 }, { name: 'idx_tickets_tag_ids' });
  await ensureIndex(
    db,
    'tickets',
    { subject: 'text', last_message_preview: 'text' },
    { name: 'idx_tickets_subject_preview_text' },
  );

  // ticket_activities
  await ensureIndex(
    db,
    'ticket_activities',
    { ticket_id: 1, created_at: 1 },
    { name: 'idx_ticket_activities_ticket_id_created_at' },
  );

  // ticket_messages
  await ensureIndex(
    db,
    'ticket_messages',
    { ticket_id: 1, created_at: 1, _id: 1 },
    { name: 'idx_ticket_messages_ticket_id_created_at' },
  );
  await ensureIndex(
    db,
    'ticket_messages',
    { ticket_id: 1, client_message_id: 1 },
    {
      name: 'uq_ticket_messages_ticket_id_client_message_id',
      unique: true,
      partialFilterExpression: { client_message_id: { $type: 'string' } },
    },
  );
  await ensureIndex(
    db,
    'ticket_messages',
    { external_id: 1 },
    { name: 'idx_ticket_messages_external_id', sparse: true },
  );
}

export async function down(_db: Db): Promise<void> {
  // Expand -> migrate -> contract policy retains indexes on rollback.
}
