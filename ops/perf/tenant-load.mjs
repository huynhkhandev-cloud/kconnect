// Build apps/api first, then run node ops/perf/tenant-load.mjs [workspaces] [requests] [concurrency].
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const api = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { MongoMemoryReplSet } = api('mongodb-memory-server');
const { MongoClient, ObjectId } = api('mongodb');
const { NestFactory, Reflector } = api('@nestjs/core');
const { ExecutionContextHost } = api('@nestjs/core/helpers/execution-context-host');

const workspaceCount = Number(process.argv[2] ?? 100);
const requests = Number(process.argv[3] ?? 5000);
const concurrency = Number(process.argv[4] ?? 2);
for (const n of [workspaceCount, requests, concurrency]) assert(Number.isSafeInteger(n) && n > 0);
assert(workspaceCount >= 2 && requests >= workspaceCount && concurrency <= requests);
const secret = randomBytes(32).toString('hex');

async function seed(db, client) {
  api('ts-node').register({
    skipProject: true,
    transpileOnly: true,
    compilerOptions: {
      module: 'CommonJS',
      target: 'ES2023',
      esModuleInterop: true,
      ignoreDeprecations: '6.0',
    },
  });
  const dir = new URL('../../apps/api/migrations/', import.meta.url);
  for (const name of (await readdir(dir)).sort()) {
    if (name.endsWith('.migration.ts')) await api('./migrations/' + name).up(db, client);
  }
  const { signAccessToken } = api('./dist/common/auth/jwt-token.util');
  const tenants = [];
  for (let i = 0; i < workspaceCount; i++) {
    const workspace_id = new ObjectId();
    const user_id = new ObjectId();
    const slug = 'load-' + i;
    const workspaceId = workspace_id.toHexString();
    const userId = user_id.toHexString();
    const auth = signAccessToken({
      workspaceId,
      userId,
      role: 'admin',
      workspaceRole: 'owner',
      sid: slug,
      ttlSeconds: 3600,
      secret,
    });
    await db
      .collection('workspaces')
      .insertOne({ _id: workspace_id, slug, name: slug, owner_user_id: user_id, status: 'active' });
    await db
      .collection('workspace_members')
      .insertOne({ workspace_id, user_id, role: 'owner', status: 'active' });
    const tickets = Array.from({ length: 100 }, (_, index) => ({
      _id: new ObjectId(),
      workspace_id,
      code: 'KC-' + (100000 + index),
      subject: slug,
      status: 'open',
      deleted_at: null,
      last_message_at: new Date(1700000000000 + index),
      contact_id: new ObjectId(),
      channel_id: new ObjectId(),
    }));
    await db.collection('tickets').insertMany(tickets);
    const ticket_id = tickets[0]._id;
    await db.collection('ticket_messages').insertMany(
      Array.from({ length: 30 }, (_, i) => ({
        workspace_id,
        ticket_id,
        created_at: new Date(1700000000000 + i),
        content: slug,
      })),
    );
    await db
      .collection('contacts')
      .insertOne({ workspace_id, email: 'buyer@example.org', deleted_at: null });
    tenants.push({ workspace_id, user_id, workspaceId, userId, ticket_id, slug, auth });
  }
  return tenants;
}

function planNodes(node) {
  if (node.queryPlan) return planNodes(node.queryPlan);
  const children = node.inputStages ?? (node.inputStage ? [node.inputStage] : []);
  return [node, ...children.flatMap(planNodes)];
}

async function plans(db, { workspace_id, user_id, ticket_id }) {
  const queries = [
    ['membership', 'workspace_members', { workspace_id, user_id }],
    ['workspace', 'workspaces', { _id: workspace_id }],
    ['inbox', 'tickets', { workspace_id, deleted_at: null }, { last_message_at: -1, _id: -1 }],
    ['code', 'tickets', { workspace_id, code: 'KC-100000' }],
    ['messages', 'ticket_messages', { workspace_id, ticket_id }, { created_at: 1 }],
    ['contact', 'contacts', { workspace_id, email: 'buyer@example.org', deleted_at: null }],
  ];
  const results = [];
  for (const [query, collection, filter, sort] of queries) {
    const cursor = db.collection(collection).find(filter).limit(30);
    if (sort) cursor.sort(sort);
    const { executionStats: stats, queryPlanner } = await cursor.explain('executionStats');
    const nodes = planNodes(queryPlanner.winningPlan);
    const index = nodes.find((node) => node.indexName)?.indexName;
    const stages = nodes.map((node) => node.stage);
    assert(
      stats.nReturned > 0 && !stages.includes('COLLSCAN') && (index || stages.includes('IDHACK')),
      query,
    );
    results.push({
      query,
      index,
      keys: stats.totalKeysExamined,
      documents: stats.totalDocsExamined,
      returned: stats.nReturned,
      sort: stages.includes('SORT'),
    });
  }
  return results;
}

function profile(app) {
  const { AppConfigService } = api('./dist/common/config/app-config.service');
  const { TenantContext } = api('./dist/common/tenancy/tenant-context.util');
  const { TenantContextMiddleware } = api('./dist/common/tenancy/tenant-context.middleware');
  const { TenantGuard } = api('./dist/common/tenancy/tenant.guard');
  const { WorkspaceStatusGuard } = api('./dist/common/tenancy/workspace-status.guard');
  const { WorkspacesService } = api('./dist/modules/workspaces');
  const { TicketsController } = api('./dist/modules/tickets/presentation/tickets.controller');
  const { TICKET_REPOSITORY } = api('./dist/modules/tickets');
  const config = app.get(AppConfigService);
  const reflector = app.get(Reflector);
  const tenant = new TenantGuard(reflector, config, app.get(WorkspacesService));
  const status = new WorkspaceStatusGuard(reflector);
  const middleware = new TenantContextMiddleware(config);
  const tickets = app.get(TICKET_REPOSITORY);

  return async function sample(row, checkInbox) {
    const user = { id: row.userId, workspaceId: row.workspaceId, teamMemberships: [] };
    const request = { method: 'GET', headers: { authorization: 'Bearer ' + row.auth }, user };
    const context = new ExecutionContextHost(
      [request],
      TicketsController,
      TicketsController.prototype.listTickets,
    );
    const start = performance.now();
    const duration = await new Promise((resolve, reject) => {
      middleware.use(request, {}, async () => {
        try {
          assert((await tenant.canActivate(context)) && status.canActivate(context));
          const elapsed = performance.now() - start;
          assert.equal(TenantContext.requireWorkspaceId(), row.workspaceId);
          assert.equal(user.workspaceRole, 'owner');
          if (checkInbox) {
            const result = await tickets.list(user, {
              view: 'all',
              sort: '-last_message_at',
              limit: 30,
            });
            assert.equal(result.items.length, 30);
            assert.equal(result.items[0].code, 'KC-100099');
            assert.equal(result.hasMore, true);
            assert(result.items.every((t) => t.subject === row.slug));
          }
          resolve(elapsed);
        } catch (error) {
          reject(error);
        }
      });
    });
    assert.equal(TenantContext.get(), undefined);
    return duration;
  };
}

async function load(sample, rows, count, checkInbox = false) {
  const elapsed = [];
  const start = performance.now();
  let next = 0;
  async function worker() {
    while (next < count) {
      const row = rows[next++ % rows.length];
      elapsed.push(await sample(row, checkInbox));
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  const throughput = Math.round((count * 1000) / (performance.now() - start));
  elapsed.sort((a, b) => a - b);
  const percentile = (p) => elapsed[Math.ceil((count * p) / 100) - 1];
  return { count, throughput, p50: percentile(50), p95: percentile(95), p99: percentile(99) };
}

const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
const client = new MongoClient(replica.getUri());
let app;
try {
  Object.assign(process.env, {
    MONGODB_URI: replica.getUri(),
    MONGODB_DB_NAME: 'tenant_load',
    NODE_ENV: 'test',
    FEATURE_MULTI_TENANT: 'true',
    ENABLE_SCHEDULED_JOBS: 'false',
    LOG_LEVEL: 'silent',
    JWT_ACCESS_SECRET: secret,
    APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  });
  await client.connect();
  const db = client.db('tenant_load');
  const rows = await seed(db, client);
  const hotQueries = await plans(db, rows[0]);
  console.table(hotQueries);
  const { AppModule } = api('./dist/app.module');
  app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
    abortOnError: false,
  });
  const sample = profile(app);
  await load(sample, rows, Math.max(workspaceCount, 500));
  const measurement = await load(sample, rows, requests);
  const inbox = await load(sample, rows, workspaceCount, true);
  console.log(
    JSON.stringify({
      node: process.version,
      mongo: (await db.admin().serverInfo()).version,
      workspaceCount,
      concurrency,
      measurement,
      inboxChecks: inbox.count,
    }),
  );
  assert(measurement.p99 < 2, 'Tenant middleware and guards must add less than 2 ms at p99');
  assert(
    hotQueries.every(
      (item) => !item.sort && item.keys <= item.returned && item.documents <= item.returned,
    ),
    'Verify hot query indexes',
  );
} finally {
  await app?.close();
  await client.close();
  await replica.stop();
}
