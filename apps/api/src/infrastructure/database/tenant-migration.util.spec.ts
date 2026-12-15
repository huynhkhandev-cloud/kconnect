import { Types, type mongo } from 'mongoose';
import { TenantContext } from '../../common/tenancy/tenant-context.util';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../test/helpers/mongo-replset.util';
import { DatabaseJobLockAdapter } from './job-lock.adapter';
import {
  backfillWorkspaceIdsBatched,
  createWorkspacePrefixedIndexes,
  ensureDefaultWorkspaceAndMemberships,
  verifyZeroMissingWorkspaceId,
} from './tenant-migration.util';

type ExplainNode = {
  stage?: string;
  inputStage?: ExplainNode;
  inputStages?: ExplainNode[];
};

function collectPlanStages(node: ExplainNode | undefined): string[] {
  if (!node) return [];
  const stages: string[] = [];
  if (node.stage) stages.push(node.stage);
  if (node.inputStage) stages.push(...collectPlanStages(node.inputStage));
  if (Array.isArray(node.inputStages)) {
    for (const child of node.inputStages) {
      stages.push(...collectPlanStages(child));
    }
  }
  return stages;
}

async function assertIndexed(
  db: mongo.Db,
  collectionName: string,
  filter: Record<string, unknown>,
  sort?: Record<string, 1 | -1>,
): Promise<void> {
  const cursor = db.collection(collectionName).find(filter);
  if (sort) cursor.sort(sort);
  const explain = (await cursor.explain('queryPlanner')) as {
    queryPlanner?: { winningPlan?: ExplainNode };
  };
  const stages = collectPlanStages(explain.queryPlanner?.winningPlan);
  const hasIndexScan = stages.some((s) => s === 'IXSCAN' || s === 'EXPRESS_IXSCAN');
  expect({ collectionName, filter, hasIndexScan, stages }).toEqual({
    collectionName,
    filter,
    hasIndexScan: true,
    stages,
  });
  expect(stages).not.toContain('COLLSCAN');
}

describe('S6.3 Single-tenant to Multi-tenant Data Migration & Rehearsal (T6.3.1 - T6.3.4)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
  });

  afterAll(async () => {
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('migrates seeded single-tenant data idempotently, achieves zero missing workspace_id, verifies IXSCAN, and namespaces job locks', async () => {
    const db = mongoCtx.connection.db!;

    // 1. Seed production-like single-tenant data (no workspace_id on any doc yet)
    const adminId = new Types.ObjectId();
    const teamId = new Types.ObjectId();
    const agentId = new Types.ObjectId();
    const ticketId = new Types.ObjectId();
    const categoryId = new Types.ObjectId();

    await db.collection('users').insertMany([
      {
        _id: adminId,
        email: 'admin@legacy.test',
        full_name: 'Legacy Admin',
        role: 'admin',
        status: 'active',
        availability: 'online',
        max_concurrent_tickets: 10,
        open_ticket_count: 1,
        skills: ['billing'],
        languages: ['vi', 'en'],
        deleted_at: null,
        created_at: new Date('2026-01-01T00:00:00Z'),
      },
      {
        _id: agentId,
        email: 'agent@legacy.test',
        full_name: 'Legacy Agent',
        role: 'agent',
        status: 'active',
        availability: 'offline',
        max_concurrent_tickets: 5,
        open_ticket_count: 2,
        skills: ['support'],
        languages: ['vi'],
        deleted_at: null,
        created_at: new Date('2026-01-02T00:00:00Z'),
      },
    ]);
    await db.collection('teams').insertOne({
      _id: teamId,
      name: 'Support',
      is_active: true,
      deleted_at: null,
    });
    await db.collection('channels').insertOne({
      name: 'Web Widget',
      type: 'web_chat',
      public_token: 'ch_pub_legacy_001',
      deleted_at: null,
    });

    await db.collection('tickets').insertMany([
      {
        _id: ticketId,
        code: 'KC-000041',
        status: 'open',
        team_id: teamId,
        assignee_id: agentId,
        deleted_at: null,
        last_message_at: new Date(),
      },
      {
        code: 'KC-000042',
        status: 'new',
        team_id: teamId,
        assignee_id: null,
        deleted_at: null,
        last_message_at: new Date(),
      },
      {
        code: 'KC-000043',
        status: 'pending',
        team_id: teamId,
        assignee_id: agentId,
        deleted_at: null,
        last_message_at: new Date(),
      },
    ]);
    await db.collection('ticket_messages').insertOne({
      ticket_id: ticketId,
      created_at: new Date(),
      content: 'Legacy message',
    });
    await db.collection('contacts').insertOne({
      email: 'customer@legacy.test',
      external_id: 'legacy_ext_1',
      deleted_at: null,
    });
    await db.collection('articles').insertOne({
      slug: 'legacy-faq',
      status: 'published',
      category_id: categoryId,
      updated_at: new Date(),
    });
    await db.collection('automation_rules').insertOne({
      trigger: 'ticket.created',
      is_active: true,
      deleted_at: null,
      position: 1,
    });
    await db
      .collection<{ _id: string; seq: number }>('counters')
      .updateOne({ _id: 'ticket_code' }, { $set: { seq: 43 } }, { upsert: true });

    // 2. Run T6.3.1 + T6.3.2 (small batchSize=2 to exercise multi-batch loop) + T6.3.3
    const firstWs = await ensureDefaultWorkspaceAndMemberships(db, {
      slug: 'default',
      name: 'Legacy Org',
    });
    expect(firstWs.createdWorkspace).toBe(true);
    expect(firstWs.workspaceId).not.toBeNull();
    expect(firstWs.membershipsCreated).toBeGreaterThanOrEqual(1);

    const wsId = firstWs.workspaceId!;
    const ownerMember = await db
      .collection('workspace_members')
      .findOne({ workspace_id: wsId, role: 'owner' });
    expect(ownerMember).not.toBeNull();

    const namespacedCounter = await db
      .collection<{ _id: string; seq: number }>('counters')
      .findOne({ _id: `ws:${wsId.toHexString()}:ticket_code` });
    expect(namespacedCounter?.seq).toBe(43);

    const firstBackfill = await backfillWorkspaceIdsBatched(db, wsId, { batchSize: 2 });
    expect(firstBackfill.totalUpdated).toBeGreaterThanOrEqual(7);

    const verify1 = await verifyZeroMissingWorkspaceId(db);
    expect(verify1.ok).toBe(true);
    expect(verify1.totalMissing).toBe(0);

    await createWorkspacePrefixedIndexes(db);

    // 3. Re-running migration is 100% idempotent no-op
    const secondWs = await ensureDefaultWorkspaceAndMemberships(db, { slug: 'default' });
    expect(secondWs.createdWorkspace).toBe(false);
    expect(secondWs.membershipsCreated).toBe(0);
    expect(secondWs.workspaceId?.equals(wsId)).toBe(true);

    const secondBackfill = await backfillWorkspaceIdsBatched(db, wsId, { batchSize: 2 });
    expect(secondBackfill.totalUpdated).toBe(0);

    // 4. Explain checks prove IXSCAN on hot workspace_id-prefixed queries
    await assertIndexed(
      db,
      'tickets',
      { workspace_id: wsId, team_id: teamId, status: 'open', deleted_at: null },
      { last_message_at: -1 },
    );
    await assertIndexed(
      db,
      'tickets',
      { workspace_id: wsId, assignee_id: agentId, status: 'open', deleted_at: null },
      { last_message_at: -1 },
    );
    await assertIndexed(db, 'tickets', { workspace_id: wsId, code: 'KC-000041' });
    await assertIndexed(
      db,
      'ticket_messages',
      { workspace_id: wsId, ticket_id: ticketId },
      { created_at: 1 },
    );
    await assertIndexed(db, 'contacts', {
      workspace_id: wsId,
      email: 'customer@legacy.test',
      deleted_at: null,
    });
    await assertIndexed(db, 'contacts', {
      workspace_id: wsId,
      external_id: 'legacy_ext_1',
      deleted_at: null,
    });
    await assertIndexed(
      db,
      'articles',
      { workspace_id: wsId, status: 'published', category_id: categoryId },
      { updated_at: -1 },
    );
    await assertIndexed(
      db,
      'automation_rules',
      { workspace_id: wsId, trigger: 'ticket.created', is_active: true, deleted_at: null },
      { position: 1 },
    );

    // 5. Workspace-namespaced job locks isolate concurrent jobs per workspace
    const lockAdapter = new DatabaseJobLockAdapter(mongoCtx.connection);
    const wsA = new Types.ObjectId().toHexString();
    const wsB = new Types.ObjectId().toHexString();

    const lockedA = await TenantContext.run({ workspaceId: wsA, source: 'job' }, () =>
      lockAdapter.acquire('sla_sweep', 'worker-1', 30_000),
    );
    const lockedB = await TenantContext.run({ workspaceId: wsB, source: 'job' }, () =>
      lockAdapter.acquire('sla_sweep', 'worker-2', 30_000),
    );
    const blockedA = await TenantContext.run({ workspaceId: wsA, source: 'job' }, () =>
      lockAdapter.acquire('sla_sweep', 'worker-2', 30_000),
    );

    expect(lockedA).toBe(true);
    expect(lockedB).toBe(true);
    expect(blockedA).toBe(false);
  });
});
