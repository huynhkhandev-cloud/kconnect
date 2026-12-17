import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type {
  AiAnswerLogDto,
  AiSettingsResponse,
  KnowledgeDocumentDto,
  SuggestTicketReplyResponse,
  TestQueryResponse,
} from '@kconnect/shared';
import type { Connection } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types';
import { up as runBillingCatalogSeedMigration } from '../../../../migrations/202612150016-billing-catalog-seed.migration';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { DOMAIN_EVENTS } from '../../../common/events/domain-events.constants';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { PasswordHasherService } from '../../auth';
import {
  BILLING_CATALOG_REPOSITORY,
  EntitlementService,
  type BillingCatalogRepository,
} from '../../billing';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  WORKSPACE_REPOSITORY,
  WorkspacesService,
  type WorkspaceRepository,
} from '../../workspaces';
import {
  KNOWLEDGE_PROVIDER,
  type HubConnectResult,
  type HubCredentials,
  type KnowledgeJobStatus,
  type KnowledgeProvider,
  type ManagedOrgProvisionResult,
  type QueryResult,
  type RemoteKnowledgeDocSummary,
  type UploadKnowledgeFileInput,
  type UpsertKnowledgeInput,
  type UpsertKnowledgeResult,
} from '../domain/knowledge-provider.port';

const TEST_ENC_KEY = Buffer.alloc(32, 0x5c).toString('base64');

interface ApiSuccess<T> {
  success: true;
  data: T;
}

class StatefulFakeContextHubProvider implements KnowledgeProvider {
  readonly docs = new Map<
    string,
    { id: string; externalId: string; title: string; body: string; orgId: string }
  >();
  readonly recordedOutputs: Array<{ auditId: string; answer: string }> = [];
  readonly lastQueries: string[] = [];
  circuitOpen = false;
  private seq = 0;

  isCircuitOpen(): boolean {
    return this.circuitOpen;
  }

  connect(credentials: HubCredentials): Promise<HubConnectResult> {
    if (credentials.apiKey.includes('badkey')) {
      return Promise.resolve({ ok: false, warnings: [], auditId: null, error: 'Invalid key' });
    }
    const warnings = credentials.apiKey.includes('manage')
      ? ['This API key includes org:manage scope; use a least-privilege key.']
      : [];
    return Promise.resolve({ ok: true, warnings, auditId: `aud_conn_${++this.seq}` });
  }

  upsert(input: UpsertKnowledgeInput): Promise<UpsertKnowledgeResult> {
    const id = input.hubDocumentId ?? `hub_doc_${++this.seq}`;
    this.docs.set(id, {
      id,
      externalId: input.externalId,
      title: input.title,
      body: input.body,
      orgId: input.credentials.orgId,
    });
    return Promise.resolve({ hubDocumentId: id, hubJobId: `job_${id}`, status: 'synced' });
  }

  uploadFile(input: UploadKnowledgeFileInput): Promise<UpsertKnowledgeResult> {
    const id = `hub_file_${++this.seq}`;
    this.docs.set(id, {
      id,
      externalId: input.externalId,
      title: input.title,
      body: input.buffer.toString('utf8'),
      orgId: input.credentials.orgId,
    });
    return Promise.resolve({ hubDocumentId: id, hubJobId: `job_${id}`, status: 'syncing' });
  }

  remove(_credentials: HubCredentials, hubDocumentId: string): Promise<{ deleted: boolean }> {
    return Promise.resolve({ deleted: this.docs.delete(hubDocumentId) });
  }

  getJob(_credentials: HubCredentials, jobId: string): Promise<KnowledgeJobStatus> {
    return Promise.resolve({
      jobId,
      status: 'completed',
      documentId: jobId.replace(/^job_/, ''),
      error: null,
    });
  }

  listDocuments(credentials: HubCredentials): Promise<RemoteKnowledgeDocSummary[]> {
    return Promise.resolve(
      Array.from(this.docs.values())
        .filter((d) => d.orgId === credentials.orgId)
        .map((d) => ({
          hubDocumentId: d.id,
          externalId: d.externalId,
          title: d.title,
          updatedAt: new Date().toISOString(),
        })),
    );
  }

  query(params: {
    credentials: HubCredentials;
    task: string;
    limit?: number;
  }): Promise<QueryResult> {
    this.lastQueries.push(params.task);
    const terms = params.task
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length >= 3);

    const matched = Array.from(this.docs.values())
      .filter((d) => d.orgId === params.credentials.orgId)
      .map((d) => {
        const hay = `${d.title} ${d.body}`.toLowerCase();
        const hitsCount = terms.filter((t) => hay.includes(t)).length;
        return { doc: d, score: hitsCount > 0 ? Math.min(0.98, 0.6 + hitsCount * 0.1) : 0 };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, params.limit ?? 8);

    return Promise.resolve({
      hits: matched.map((m) => ({
        documentId: m.doc.id,
        title: m.doc.title,
        snippet: m.doc.body,
        score: m.score,
        source: 'policy',
      })),
      instructions: ['Always answer concisely and stay strictly grounded.'],
      facts: [],
      missing: matched.length === 0 ? ['No matching document found'] : [],
      auditId: `aud_q_${++this.seq}`,
    });
  }

  recordAnswer(params: { auditId: string; answer: string }): Promise<void> {
    this.recordedOutputs.push({ auditId: params.auditId, answer: params.answer });
    return Promise.resolve();
  }

  provisionManagedOrg(params: {
    workspaceId: string;
    workspaceSlug: string;
  }): Promise<ManagedOrgProvisionResult> {
    return Promise.resolve({
      orgId: `org_managed_${params.workspaceSlug}`,
      apiKey: `orgk_managed_${randomBytes(12).toString('hex')}`,
      baseUrl: 'https://context-hub.letridev.cloud',
    });
  }
}

describe('EPIC-7 AI Knowledge & Auto-Reply Controller (S7.1-S7.4 + T7.6.4 integration)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let fakeHub: StatefulFakeContextHubProvider;
  let adminToken: string;
  let agentToken: string;
  let workspaceId: string;

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    fakeHub = new StatefulFakeContextHubProvider();

    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongoCtx.uri;
    process.env.MONGODB_DB_NAME = mongoCtx.dbName;
    process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
    process.env.APP_ENCRYPTION_KEY = TEST_ENC_KEY;
    process.env.DASHBOARD_URL = 'https://app.kconnect.test';
    process.env.FEATURE_MULTI_TENANT = 'true';
    process.env.ENABLE_SCHEDULED_JOBS = 'false';
    process.env.LOG_LEVEL = 'silent';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(KNOWLEDGE_PROVIDER)
      .useValue(fakeHub)
      .compile();

    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();

    const connection = app.get<Connection>(getConnectionToken());
    await connection.asPromise();
    await runBillingCatalogSeedMigration(
      connection.db as unknown as Parameters<typeof runBillingCatalogSeedMigration>[0],
    );

    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasherService);
    const workspacesService = app.get(WorkspacesService);
    const entitlementService = app.get(EntitlementService);
    const passwordHash = await hasher.hash('StrongPass123!');

    const admin = await userRepo.create({
      email: 'ai-admin@kconnect.test',
      passwordHash,
      fullName: 'AI Admin',
      role: 'admin',
      status: 'active',
      emailVerifiedAt: new Date(),
    });
    const agent = await userRepo.create({
      email: 'ai-agent@kconnect.test',
      passwordHash,
      fullName: 'AI Agent',
      role: 'agent',
      status: 'active',
      emailVerifiedAt: new Date(),
    });

    const { workspace } = await workspacesService.createWorkspaceWithOwner({
      name: 'AI Test Workspace',
      slug: 'ai-test-ws',
      ownerUserId: admin.id,
      locale: 'en',
      timeZone: 'UTC',
    });
    workspaceId = workspace.id;

    const workspaceRepo = app.get<WorkspaceRepository>(WORKSPACE_REPOSITORY);
    await workspaceRepo.createMember({
      workspaceId: workspace.id,
      userId: agent.id,
      role: 'agent',
      status: 'active',
    });

    await entitlementService.ensureFreeSubscriptionForWorkspace(workspace.id);

    const loginAdmin = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'ai-admin@kconnect.test', password: 'StrongPass123!' })
      .expect(200);
    adminToken = (loginAdmin.body as ApiSuccess<{ access_token: string }>).data.access_token;

    const loginAgent = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'ai-agent@kconnect.test', password: 'StrongPass123!' })
      .expect(200);
    agentToken = (loginAgent.body as ApiSuccess<{ access_token: string }>).data.access_token;
  });

  afterAll(async () => {
    delete process.env.FEATURE_MULTI_TENANT;
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('T7.4.1 enforces 402 plan gating on Free plan, then unlocks on Business plan', async () => {
    const blockedRes = await request(server())
      .get('/api/v1/ai/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(402);

    const blockedBody = blockedRes.body as { error: { code: string } };
    expect(blockedBody.error.code).toBe('feature_not_in_plan');

    // Upgrade workspace to Business plan (includes ai_knowledge, ai_suggest_replies, ai_auto_reply)
    const catalogRepo = app.get<BillingCatalogRepository>(BILLING_CATALOG_REPOSITORY);
    const entitlementService = app.get(EntitlementService);
    const businessPlan = await catalogRepo.findPlanByCode('business');
    const sub = await catalogRepo.findSubscriptionByWorkspaceId(workspaceId);
    expect(businessPlan).not.toBeNull();
    expect(sub).not.toBeNull();
    await catalogRepo.updateSubscription(sub!.id, {
      planId: businessPlan!.id,
      planVersion: businessPlan!.planVersion,
    });
    entitlementService.invalidateCache(workspaceId);

    const okRes = await request(server())
      .get('/api/v1/ai/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const settings = (okRes.body as ApiSuccess<AiSettingsResponse>).data;
    expect(settings.mode).toBe('off');
    expect(settings.hub.connected).toBe(false);
    expect(JSON.stringify(settings)).not.toContain('keyCiphertext');
  });

  it('S7.1 + S7.2 connects Context Hub, blocks Secret Guard leaks, syncs docs, uploads file, and runs PII-redacted test-query', async () => {
    const fakeKey = `${'orgk_'}live_${randomBytes(12).toString('hex')}`;
    const connRes = await request(server())
      .post('/api/v1/ai/hub/connect')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        org_id: 'acme_vn',
        api_key: fakeKey,
      })
      .expect(200);

    const settings = (connRes.body as ApiSuccess<AiSettingsResponse>).data;
    expect(settings.hub.connected).toBe(true);
    expect(settings.hub.status).toBe('ok');
    expect(settings.hub.org_id).toBe('acme_vn');
    expect(settings.hub.key_last4).toBe(fakeKey.slice(-4));
    expect(JSON.stringify(connRes.body)).not.toContain(fakeKey);

    // T7.2.3 Secret Guard rejects document containing AWS-style key
    const fakeAws = `${'AKIA'}${'IOSFODNN7EXAMPLE'}`;
    await request(server())
      .post('/api/v1/ai/knowledge')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Internal Ops',
        source: 'docs',
        body: `Do not share ${fakeAws} in tickets.`,
      })
      .expect(422);

    // Create & auto-sync a clean refund policy doc
    const docRes = await request(server())
      .post('/api/v1/ai/knowledge')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Refund Policy',
        source: 'standards',
        language: 'en',
        body: 'Customers can request a full refund within 14 days of purchase for unused items.',
      })
      .expect(201);
    const createdDoc = (docRes.body as ApiSuccess<KnowledgeDocumentDto>).data;
    expect(createdDoc.status).toBe('synced');
    expect(createdDoc.hub_document_id).toBeTruthy();

    // Upload a markdown file & poll its job status
    const uploadRes = await request(server())
      .post('/api/v1/ai/knowledge/upload')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('title', 'Shipping FAQ')
      .field('source', 'docs')
      .field('language', 'en')
      .attach('file', Buffer.from('Standard shipping takes 2 to 3 business days.'), {
        filename: 'shipping.md',
        contentType: 'text/markdown',
      })
      .expect(201);
    const uploadedDoc = (uploadRes.body as ApiSuccess<KnowledgeDocumentDto>).data;
    expect(uploadedDoc.status).toBe('syncing');

    const polledRes = await request(server())
      .get(`/api/v1/ai/knowledge/${uploadedDoc.id}/job`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((polledRes.body as ApiSuccess<KnowledgeDocumentDto>).data.status).toBe('synced');

    // Run "Try it" test-query with PII -> redacted before hub, returns grounded answer + citation + consumes 1 credit
    const tqRes = await request(server())
      .post('/api/v1/ai/knowledge/test-query')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        query: 'My email is buyer@example.com, what is your refund policy?',
        language: 'en',
      })
      .expect(200);
    const tq = (tqRes.body as ApiSuccess<TestQueryResponse>).data;
    expect(tq.redacted_query).not.toContain('buyer@example.com');
    expect(tq.redacted_query).toContain('[REDACTED_EMAIL]');
    expect(tq.outcome).toBe('suggested');
    expect(tq.answer).toContain('14 days');
    expect(tq.citations.length).toBeGreaterThanOrEqual(1);
    expect(tq.credits_consumed).toBe(1);
  });

  it('S7.3 + S7.5 auto-replies to inbound ticket message, hands off out-of-scope, supports agent suggest-reply, and logs answers', async () => {
    // Create a channel + contact + ticket via standard APIs
    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'AI Web Widget',
        type: 'web_chat',
        allowed_origins: ['https://shop.example.com'],
      })
      .expect(201);
    const channelId = (chRes.body as ApiSuccess<{ id: string }>).data.id;

    // Enable auto mode explicitly opted-in for this channel
    await request(server())
      .put('/api/v1/ai/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        mode: 'auto',
        channels: [channelId],
        guardrails: { min_hits: 1, max_replies_per_ticket: 3 },
      })
      .expect(200);

    const contactRes = await request(server())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Alice Customer', email: 'alice@example.com' })
      .expect(201);
    const contactId = (contactRes.body as ApiSuccess<{ id: string }>).data.id;

    const ticketRes = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        subject: 'Refund inquiry',
        message: 'Hello, I have a question about refunds.',
        channel_id: channelId,
        contact_id: contactId,
        assignee_id: null,
      })
      .expect(201);
    const ticketId = (ticketRes.body as ApiSuccess<{ id: string }>).data.id;

    // Emit inbound contact message event inside TenantContext -> AutoReplyService should post grounded bot reply
    const events = app.get(EventEmitter2);
    await TenantContext.run(
      { workspaceId, workspaceSlug: 'ai-test-ws', workspaceRole: 'owner', source: 'event' },
      async () => {
        await events.emitAsync(DOMAIN_EVENTS.MESSAGE_CREATED, {
          ticketId,
          teamId: null,
          assigneeId: null,
          contactId,
          messageId: `msg_in_${Date.now()}`,
          senderType: 'contact',
          senderId: contactId,
          type: 'text',
          content: 'Can I get a refund within 14 days? Email me at alice@example.com',
          isInternal: false,
          mentionUserIds: [],
          attachmentIds: [],
          clientMessageId: null,
          deliveryStatus: 'sent',
          createdAt: new Date(),
        });
      },
    );

    // Verify bot reply was created on the ticket with AI assistant label & citations
    const msgsRes = await request(server())
      .get(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const rawMsgData = (
      msgsRes.body as ApiSuccess<
        | Array<{ sender_type: string; content: string }>
        | { items: Array<{ sender_type: string; content: string }> }
      >
    ).data;
    const msgs = Array.isArray(rawMsgData) ? rawMsgData : rawMsgData.items;
    const botMsg = msgs.find((m) => m.sender_type === 'bot');
    expect(botMsg).toBeDefined();
    expect(botMsg?.content).toContain('14 days');
    expect(fakeHub.recordedOutputs.length).toBeGreaterThanOrEqual(1);

    // Agent calls POST /tickets/:id/ai/suggest
    const suggestRes = await request(server())
      .post(`/api/v1/tickets/${ticketId}/ai/suggest`)
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    const suggest = (suggestRes.body as ApiSuccess<SuggestTicketReplyResponse>).data;
    expect(suggest.outcome).toBe('suggested');
    expect(suggest.draft).toContain('14 days');
    expect(suggest.citations.length).toBeGreaterThanOrEqual(1);

    // Out-of-scope / human request triggers handoff + internal note
    await TenantContext.run(
      { workspaceId, workspaceSlug: 'ai-test-ws', workspaceRole: 'owner', source: 'event' },
      async () => {
        await events.emitAsync(DOMAIN_EVENTS.MESSAGE_CREATED, {
          ticketId,
          teamId: null,
          assigneeId: null,
          contactId,
          messageId: `msg_oos_${Date.now()}`,
          senderType: 'contact',
          senderId: contactId,
          type: 'text',
          content: 'Please connect me with a human agent right now',
          isInternal: false,
          mentionUserIds: [],
          attachmentIds: [],
          clientMessageId: null,
          deliveryStatus: 'sent',
          createdAt: new Date(),
        });
      },
    );

    const answersRes = await request(server())
      .get('/api/v1/ai/answers')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const logData = (
      answersRes.body as ApiSuccess<{
        items: AiAnswerLogDto[];
        analytics: { sent: number; suggested: number; handoff: number; total_credits: number };
      }>
    ).data;
    expect(logData.analytics.sent).toBeGreaterThanOrEqual(1);
    expect(logData.analytics.handoff).toBeGreaterThanOrEqual(1);
    expect(logData.analytics.total_credits).toBeGreaterThanOrEqual(2);
  });

  it('T7.4.4 downgrade forces auto mode down to suggest/off & T7.6.4 managed provisioning + disconnect work cleanly', async () => {
    // Provision managed hub org (T7.6.4)
    const managedRes = await request(server())
      .post('/api/v1/ai/hub/provision-managed')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const managed = (managedRes.body as ApiSuccess<AiSettingsResponse>).data;
    expect(managed.provider).toBe('managed_context_hub');
    expect(managed.hub.connected).toBe(true);
    expect(managed.hub.org_id).toContain('org_managed_');

    // Downgrade to Starter (has ai_suggest_replies=true, ai_auto_reply=false) -> mode must drop from 'auto' to 'suggest'
    const catalogRepo = app.get<BillingCatalogRepository>(BILLING_CATALOG_REPOSITORY);
    const entitlementService = app.get(EntitlementService);
    const starterPlan = await catalogRepo.findPlanByCode('starter');
    const sub = await catalogRepo.findSubscriptionByWorkspaceId(workspaceId);
    await catalogRepo.updateSubscription(sub!.id, {
      planId: starterPlan!.id,
      planVersion: starterPlan!.planVersion,
    });
    entitlementService.invalidateCache(workspaceId);
    await app.get(EventEmitter2).emitAsync(DOMAIN_EVENTS.ENTITLEMENTS_CHANGED, {
      workspaceId,
      reason: 'test_downgrade_starter',
    });

    const afterDowngrade = await request(server())
      .get('/api/v1/ai/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((afterDowngrade.body as ApiSuccess<AiSettingsResponse>).data.mode).toBe('suggest');

    // Disconnect wipes key & marks docs pending
    const discRes = await request(server())
      .delete('/api/v1/ai/hub')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const discBody = discRes.body as ApiSuccess<{
      disconnected: boolean;
      docs_marked_pending: number;
    }>;
    expect(discBody.data.disconnected).toBe(true);
    expect(discBody.data.docs_marked_pending).toBeGreaterThanOrEqual(2);
  });
});
