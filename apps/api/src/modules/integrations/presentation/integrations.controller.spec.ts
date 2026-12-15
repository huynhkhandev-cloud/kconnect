import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import type {
  CreateApiTokenResponse,
  CreateWebhookEndpointResponse,
  WebhookDeliveryDto,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { DOMAIN_EVENTS } from '../../../common/events/domain-events.constants';
import { PasswordHasherService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { OutboundWebhooksService } from '../application/outbound-webhooks.service';
import {
  WEBHOOK_HTTP_CLIENT,
  type WebhookDispatchRequest,
  type WebhookHttpClient,
} from '../domain/webhook-http.port';
import { computeOutboundWebhookSignature } from '../domain/webhook-security.util';

const TEST_ENC_KEY = randomBytes(32).toString('base64');

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('S4.7 Public API Tokens & Outbound Webhooks (integration)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let adminToken: string;
  let webhooksService: OutboundWebhooksService;
  const receivedDispatches: WebhookDispatchRequest[] = [];
  let failNextDispatches = 0;

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();

    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongoCtx.uri;
    process.env.MONGODB_DB_NAME = mongoCtx.dbName;
    process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
    process.env.APP_ENCRYPTION_KEY = TEST_ENC_KEY;
    process.env.ENABLE_SCHEDULED_JOBS = 'false';
    process.env.RATE_LIMIT_GENERAL_PER_MIN = '12';
    process.env.LOG_LEVEL = 'silent';

    const fakeWebhookHttp: WebhookHttpClient = {
      post: async (req) => {
        receivedDispatches.push(req);
        if (failNextDispatches > 0) {
          failNextDispatches--;
          return Promise.resolve({ status: 503, ok: false, errorMessage: 'Upstream 503' });
        }
        return Promise.resolve({ status: 200, ok: true });
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(WEBHOOK_HTTP_CLIENT)
      .useValue(fakeWebhookHttp)
      .compile();

    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();

    webhooksService = app.get(OutboundWebhooksService);

    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasherService);
    const password = randomBytes(24).toString('base64url');
    const passwordHash = await hasher.hash(password);

    await userRepo.create({
      email: 'int-admin@kconnect.test',
      passwordHash,
      fullName: 'Integrations Admin',
      role: 'admin',
      status: 'active',
    });

    const loginRes = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'int-admin@kconnect.test', password })
      .expect(200);
    adminToken = (loginRes.body as ApiSuccess<{ access_token: string }>).data.access_token;
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  async function issueToken(scopes: string[]) {
    const response = await request(server())
      .post('/api/v1/integrations/api-tokens')
      .set('Authorization', 'Bearer ' + adminToken)
      .send({ name: 'Integration test', scopes })
      .expect(201);
    return (response.body as ApiSuccess<CreateApiTokenResponse>).data;
  }

  it('FR-INT-001 denies cross-scope joins, privileged operations and expired tokens', async () => {
    const issued = await issueToken(['contacts:read', 'tickets:write']);
    const bearer = 'Bearer ' + issued.plain_token;
    await request(server()).get('/api/v1/contacts').set('Authorization', bearer).expect(200);
    const tokens = mongoCtx.connection.collection('api_tokens');
    const stored = await tokens.findOne({ token_prefix: issued.token_prefix });
    expect(stored?.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(issued.plain_token);
    expect(stored?.last_used_at).toBeInstanceOf(Date);
    await request(server())
      .get('/api/v1/contacts/6571a0ee0000000000000042/tickets')
      .set('Authorization', bearer)
      .expect(403);
    await request(server())
      .post('/api/v1/tickets/bulk')
      .set('Authorization', bearer)
      .send({})
      .expect(403);
    await request(server())
      .post('/api/v1/contacts')
      .set('Authorization', bearer)
      .send({})
      .expect(403);
    await tokens.updateOne(
      { token_prefix: issued.token_prefix },
      { $set: { expires_at: new Date(0) } },
    );
    await request(server()).get('/api/v1/contacts').set('Authorization', bearer).expect(401);
  });

  it('FR-INT-001 shares a rate limit across routes for one token and isolates other tokens', async () => {
    const first = await issueToken(['contacts:read', 'kb:read']);
    const second = await issueToken(['contacts:read']);
    for (let i = 0; i < 12; i++) {
      await request(server())
        .get('/api/v1/contacts')
        .set('Authorization', 'Bearer ' + first.plain_token)
        .expect(200);
    }
    await request(server())
      .get('/api/v1/kb/categories')
      .set('Authorization', 'Bearer ' + first.plain_token)
      .expect(429);
    await request(server())
      .get('/api/v1/contacts')
      .set('Authorization', 'Bearer ' + second.plain_token)
      .expect(200);
  });

  it('FR-INT-002 sends public message events in snake_case and excludes internal notes', async () => {
    await request(server())
      .post('/api/v1/integrations/webhooks')
      .set('Authorization', 'Bearer ' + adminToken)
      .send({
        name: 'Messages',
        url: 'https://hooks.example.org/messages',
        events: ['message.created'],
      })
      .expect(201);
    const before = receivedDispatches.length;
    const events = app.get(EventEmitter2);
    await events.emitAsync(DOMAIN_EVENTS.MESSAGE_CREATED, {
      ticketId: '6571a0ee0000000000000042',
      messageId: '6571a0ee0000000000000043',
      isInternal: true,
      type: 'note',
      createdAt: new Date(),
      content: 'private',
    });
    expect(receivedDispatches).toHaveLength(before);
    await webhooksService.onMessageCreated({
      ticketId: '6571a0ee0000000000000042',
      messageId: '6571a0ee0000000000000044',
      isInternal: false,
      content: 'hello',
    });
    expect(JSON.parse(receivedDispatches[before]!.body)).toMatchObject({
      event: 'message.created',
      data: { ticket_id: '6571a0ee0000000000000042', content: 'hello' },
    });
  });

  it('enforces API token scopes, rejects revoked tokens, signs webhooks, blocks SSRF, and retries failed deliveries', async () => {
    // 1. Create API token scoped strictly to tickets:read
    const tokRes = await request(server())
      .post('/api/v1/integrations/api-tokens')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Read Tickets Only', scopes: ['tickets:read'], expires_in_days: 30 })
      .expect(201);
    const createdToken = (tokRes.body as ApiSuccess<CreateApiTokenResponse>).data;
    expect(createdToken.plain_token.startsWith('kc_live_')).toBe(true);

    // Allowed endpoint with granted scope
    await request(server())
      .get('/api/v1/tickets')
      .set('Authorization', `Bearer ${createdToken.plain_token}`)
      .expect(200);

    // Forbidden: missing contacts:read scope
    await request(server())
      .get('/api/v1/contacts')
      .set('Authorization', `Bearer ${createdToken.plain_token}`)
      .expect(403);

    // Forbidden: admin integration management never allowed for API tokens
    await request(server())
      .get('/api/v1/integrations/api-tokens')
      .set('Authorization', `Bearer ${createdToken.plain_token}`)
      .expect(403);

    // Revoke token -> 401
    await request(server())
      .delete(`/api/v1/integrations/api-tokens/${createdToken.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    await request(server())
      .get('/api/v1/tickets')
      .set('Authorization', `Bearer ${createdToken.plain_token}`)
      .expect(401);

    // 2. SSRF guard blocks private/internal webhook URLs
    await request(server())
      .post('/api/v1/integrations/webhooks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Internal SSRF attempt',
        url: 'https://169.254.169.254/latest/meta-data',
        events: ['ticket.created'],
      })
      .expect(422);

    // 3. Create valid HTTPS webhook endpoint
    const hookRes = await request(server())
      .post('/api/v1/integrations/webhooks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Partner CRM Hook',
        url: 'https://hooks.partner.example.com/kconnect',
        events: ['ticket.created'],
      })
      .expect(201);
    const hook = (hookRes.body as ApiSuccess<CreateWebhookEndpointResponse>).data;
    expect(hook.signing_secret.startsWith('whsec_')).toBe(true);

    // 4. First attempt fails (503) -> pending retry; retry succeeds -> delivered with valid HMAC
    failNextDispatches = 1;
    await webhooksService.dispatchEvent('ticket.created', {
      ticket_id: '6571a0ee0000000000000042',
      code: 'KC-000042',
    });

    const afterFailRes = await request(server())
      .get(`/api/v1/integrations/webhooks/${hook.id}/deliveries`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const afterFail = (afterFailRes.body as ApiSuccess<WebhookDeliveryDto[]>).data;
    expect(afterFail[0]?.status).toBe('pending');
    expect(afterFail[0]?.attempt_count).toBe(1);
    expect(afterFail[0]?.next_retry_at).not.toBeNull();

    // Advance clock past 30s backoff and process due retries
    const future = new Date(Date.now() + 60_000);
    const retried = await Promise.all([
      webhooksService.processDueRetries(future),
      webhooksService.processDueRetries(future),
    ]);
    expect(retried.sort()).toEqual([0, 1]);

    const afterRetryRes = await request(server())
      .get(`/api/v1/integrations/webhooks/${hook.id}/deliveries`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const afterRetry = (afterRetryRes.body as ApiSuccess<WebhookDeliveryDto[]>).data;
    expect(afterRetry[0]?.status).toBe('delivered');
    expect(afterRetry[0]?.attempt_count).toBe(2);

    // Verify HMAC-SHA256 signature header matches signing secret
    const lastDispatch = receivedDispatches[receivedDispatches.length - 1]!;
    const expectedSig = computeOutboundWebhookSignature(hook.signing_secret, lastDispatch.body);
    expect(lastDispatch.headers['X-KConnect-Signature']).toBe(expectedSig);
    expect(lastDispatch.headers['X-KConnect-Event']).toBe('ticket.created');
  });

  it('FR-INT-002 retries the same signed delivery up to five attempts and exposes the final failure', async () => {
    const created = await request(server())
      .post('/api/v1/integrations/webhooks')
      .set('Authorization', 'Bearer ' + adminToken)
      .send({
        name: 'Escalation',
        url: 'https://hooks.example.org/escalation',
        events: ['sla.breached'],
      })
      .expect(201);
    const hook = (created.body as ApiSuccess<CreateWebhookEndpointResponse>).data;
    const before = receivedDispatches.length;
    failNextDispatches = 5;
    await webhooksService.dispatchEvent('sla.breached', { ticketId: '6571a0ee0000000000000042' });
    for (const delay of [30, 120, 480, 1920]) {
      const [pending] = await webhooksService.listDeliveries(hook.id);
      const due = new Date(pending!.next_retry_at!);
      expect(await webhooksService.processDueRetries(new Date(due.getTime() - 1))).toBe(0);
      expect(await webhooksService.processDueRetries(due)).toBe(1);
      const [next] = await webhooksService.listDeliveries(hook.id);
      if (next!.next_retry_at)
        expect(Date.parse(next!.next_retry_at) - due.getTime()).toBe(delay * 4 * 1000);
    }
    const result = await request(server())
      .get('/api/v1/integrations/webhooks/' + hook.id + '/deliveries')
      .set('Authorization', 'Bearer ' + adminToken)
      .expect(200);
    const [log] = (result.body as ApiSuccess<WebhookDeliveryDto[]>).data;
    expect(log).toMatchObject({
      status: 'failed',
      attempt_count: 5,
      response_status: 503,
      next_retry_at: null,
    });
    const attempts = receivedDispatches.slice(before);
    expect(attempts).toHaveLength(5);
    for (const attempt of attempts) {
      expect(attempt.headers['X-KConnect-Delivery-Id']).toBe(log!.delivery_id);
      expect(attempt.headers['X-KConnect-Signature']).toBe(
        computeOutboundWebhookSignature(hook.signing_secret, attempt.body),
      );
    }
  });
});
