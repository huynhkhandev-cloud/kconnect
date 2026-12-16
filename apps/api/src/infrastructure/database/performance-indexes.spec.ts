import { resolve } from 'node:path';
import type { mongo } from 'mongoose';
import { Types } from 'mongoose';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../test/helpers/mongo-replset.util';
import { runMigrations } from './migrations.util';

type ExplainNode = {
  stage?: string;
  queryPlan?: ExplainNode;
  inputStage?: ExplainNode;
  inputStages?: ExplainNode[];
};

function collectPlanStages(node: ExplainNode | undefined): string[] {
  if (!node) return [];
  const stages: string[] = [];
  if (node.queryPlan) return collectPlanStages(node.queryPlan);
  if (node.stage) stages.push(node.stage);
  if (node.inputStage) stages.push(...collectPlanStages(node.inputStage));
  if (Array.isArray(node.inputStages)) {
    for (const child of node.inputStages) {
      stages.push(...collectPlanStages(child));
    }
  }
  return stages;
}

async function assertIndexedQuery(
  db: mongo.Db,
  collectionName: string,
  filter: Record<string, unknown>,
  sort?: Record<string, 1 | -1>,
): Promise<string[]> {
  const cursor = db.collection(collectionName).find(filter);
  if (sort) cursor.sort(sort);
  const explain = (await cursor.explain('queryPlanner')) as {
    queryPlanner?: { winningPlan?: ExplainNode };
  };
  const stages = collectPlanStages(explain.queryPlanner?.winningPlan);
  const hasIndexScan = stages.some((stage) => stage === 'IXSCAN' || stage === 'EXPRESS_IXSCAN');
  expect({ collectionName, filter, hasIndexScan, stages }).toEqual({
    collectionName,
    filter,
    hasIndexScan: true,
    stages,
  });
  expect(stages).not.toContain('COLLSCAN');
  return stages;
}

describe('S5.5 / T5.5.3 Hot Query Index Verification (zero COLLSCAN across migrations)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    const migrationsDir = resolve(__dirname, '../../../migrations');
    await runMigrations({
      uri: mongoCtx.uri,
      dbName: mongoCtx.dbName,
      migrationsDir,
    });
  });

  afterAll(async () => {
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('uses IXSCAN (never COLLSCAN) on all hot inbox, messaging, contact, KB, token, and outbox queries', async () => {
    const db = mongoCtx.connection.db!;
    const teamId = new Types.ObjectId();
    const agentId = new Types.ObjectId();
    const ticketId = new Types.ObjectId();
    const workspaceId = new Types.ObjectId();
    const categoryId = new Types.ObjectId();

    await db.collection('tickets').insertOne({
      workspace_id: workspaceId,
      code: 'KC-000001',
      status: 'open',
      team_id: teamId,
      assignee_id: agentId,
      deleted_at: null,
      last_message_at: new Date(),
      sla: { status: 'at_risk', next_check_at: new Date() },
    });
    await db.collection('ticket_messages').insertOne({
      ticket_id: ticketId,
      created_at: new Date(),
      content: 'Hello',
    });
    await db.collection('contacts').insertOne({
      email: 'vip@example.com',
      external_id: 'ext_1',
      deleted_at: null,
    });
    await db.collection('articles').insertOne({
      workspace_id: workspaceId,
      slug: 'vat-guide',
      status: 'published',
      category_id: categoryId,
      updated_at: new Date(),
    });
    await db.collection('api_tokens').insertOne({
      token_hash: 'abc123hash',
    });
    await db.collection('domain_event_outbox').insertOne({
      event_id: 'evt_1',
      status: 'pending',
      next_attempt_at: new Date(),
    });
    await db.collection('users').insertOne({
      email: 'agent@example.com',
      deleted_at: null,
    });
    await db.collection('channels').insertOne({
      public_token: 'ch_pub_123',
      deleted_at: null,
    });
    await db.collection('automation_rules').insertOne({
      trigger: 'ticket.created',
      is_active: true,
      deleted_at: null,
      position: 1,
    });

    const ticketIndexes = await db.collection('tickets').indexes();
    expect(ticketIndexes).toContainEqual(
      expect.objectContaining({
        key: { workspace_id: 1, deleted_at: 1, last_message_at: -1, _id: -1 },
      }),
    );
    const inboxStages = await assertIndexedQuery(
      db,
      'tickets',
      { workspace_id: workspaceId, deleted_at: null },
      { last_message_at: -1, _id: -1 },
    );
    expect(inboxStages).not.toContain('SORT');

    // 1. Inbox team queue / status filter
    await assertIndexedQuery(
      db,
      'tickets',
      { team_id: teamId, status: 'open', deleted_at: null },
      { last_message_at: -1 },
    );

    // 2. Agent assigned inbox
    await assertIndexedQuery(
      db,
      'tickets',
      { assignee_id: agentId, status: 'open', deleted_at: null },
      { last_message_at: -1 },
    );

    // 3. Ticket code lookup
    await assertIndexedQuery(db, 'tickets', { code: 'KC-000001' });

    // 4. Ticket message thread pagination
    await assertIndexedQuery(db, 'ticket_messages', { ticket_id: ticketId }, { created_at: 1 });

    // 5. Contact email & external_id lookups (partial unique index filters deleted_at: null)
    await assertIndexedQuery(db, 'contacts', { email: 'vip@example.com' });
    await assertIndexedQuery(db, 'contacts', { external_id: 'ext_1', deleted_at: null });

    // 6. KB public article slug & category listing
    await assertIndexedQuery(db, 'articles', { slug: 'vat-guide' });
    await assertIndexedQuery(db, 'articles', { workspace_id: workspaceId, slug: 'vat-guide' });
    await assertIndexedQuery(
      db,
      'articles',
      { status: 'published', category_id: categoryId },
      { updated_at: -1 },
    );

    // 7. API token hash lookup
    await assertIndexedQuery(db, 'api_tokens', { token_hash: 'abc123hash' });

    // 8. Outbox pending relay poll
    await assertIndexedQuery(db, 'domain_event_outbox', {
      status: 'pending',
      next_attempt_at: { $lte: new Date() },
    });

    // 9. Auth user login & widget channel lookup & automation rule lookup (S5.5 migration 0013)
    await assertIndexedQuery(db, 'users', { email: 'agent@example.com', deleted_at: null });
    await assertIndexedQuery(db, 'channels', { public_token: 'ch_pub_123', deleted_at: null });
    await assertIndexedQuery(
      db,
      'automation_rules',
      { trigger: 'ticket.created', is_active: true, deleted_at: null },
      { position: 1 },
    );
  });
});
