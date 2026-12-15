import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  CategoryResponse,
  ChannelResponse,
  ContactResponse,
  TicketResponse,
  TicketSuggestionResponse,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../auth';
import { TicketsService } from '../../tickets';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  LLM_HTTP_CLIENT,
  type LlmChatCompletionRequest,
  type LlmHttpClient,
} from '../domain/ticket-classifier.port';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('FR-CLS-006 / S4.1 TicketClassifier port, keyword + LLM adapters, PII redaction & auto-apply', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let adminToken: string;
  let ticketsService: TicketsService;
  const capturedLlmRequests: LlmChatCompletionRequest[] = [];

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env['NODE_ENV'] = 'test';
    process.env['PORT'] = '4000';
    process.env['MONGODB_URI'] = mongoCtx.uri;
    process.env['MONGODB_DB_NAME'] = mongoCtx.dbName;
    process.env['JWT_ACCESS_SECRET'] = randomBytes(32).toString('hex');
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 44).toString('base64');
    process.env['ENABLE_SCHEDULED_JOBS'] = 'false';
    process.env['FEATURE_AI_CLASSIFIER'] = 'true';
    process.env['LLM_BASE_URL'] = 'https://llm.local.test/v1';
    process.env['LLM_API_KEY'] = 'sk-test-stub-key-not-real';
    process.env['LLM_MAX_CALLS_PER_MIN'] = '1';
    process.env['LOG_LEVEL'] = 'silent';

    const fakeLlm: LlmHttpClient = {
      completeJson: (req) => {
        capturedLlmRequests.push(req);
        return Promise.resolve(
          JSON.stringify({
            category_slug: 'billing',
            priority: 'urgent',
            sentiment: 'negative',
            language: 'vi',
            confidence: 0.93,
            rationale: 'Customer reported urgent double charge',
          }),
        );
      },
    };

    const modRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(LLM_HTTP_CLIENT)
      .useValue(fakeLlm)
      .compile();

    app = modRef.createNestApplication();
    configureApplication(app);
    await app.init();

    ticketsService = app.get(TicketsService);
    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasherService);
    await userRepo.create({
      email: 'admin-ai@example.com',
      fullName: 'AI Admin',
      passwordHash: await hasher.hash('AiPass123!'),
      role: 'admin',
      status: 'active',
    });

    const loginRes = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'admin-ai@example.com', password: 'AiPass123!' })
      .expect(200);
    adminToken = (loginRes.body as ApiSuccess<{ access_token: string }>).data.access_token;
  });

  afterAll(async () => {
    delete process.env['FEATURE_AI_CLASSIFIER'];
    delete process.env['LLM_BASE_URL'];
    delete process.env['LLM_API_KEY'];
    delete process.env['LLM_MAX_CALLS_PER_MIN'];
    await app.close();
    await mongoCtx.cleanup();
  });

  it('suggests category/priority via keyword by default (suggest-only), supports apply/dismiss, and guards LLM with PII redaction + rate fallback', async () => {
    const catRes = await request(server())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Billing', slug: 'billing' })
      .expect(201);
    const billingCat = (catRes.body as ApiSuccess<CategoryResponse>).data;

    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'AI Chat', allowed_origins: ['https://ai.example.com'] })
      .expect(201);
    const channelId = (chRes.body as ApiSuccess<ChannelResponse>).data.id;

    const contactRes = await request(server())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Minh', email: 'minh@example.com' })
      .expect(201);
    const contactId = (contactRes.body as ApiSuccess<ContactResponse>).data.id;

    // 1. Default mode = keyword + suggest_only -> ticket created with suggestion pending, ticket NOT mutated
    const t1 = await ticketsService.createTicketForVisitor({
      contactId,
      channelId,
      subject: 'Yêu cầu hoàn tiền hóa đơn',
      message: 'Tôi bị trừ tiền 2 lần khi thanh toán.',
    });

    const sug1Res = await request(server())
      .get(`/api/v1/tickets/${t1.ticket.id}/suggestion`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const sug1 = (sug1Res.body as ApiSuccess<TicketSuggestionResponse>).data;
    expect(sug1.provider).toBe('keyword');
    expect(sug1.status).toBe('pending');
    expect(sug1.suggested_category_id).toBe(billingCat.id);
    expect(sug1.suggested_priority).toBe('high');
    expect(sug1.language).toBe('vi');
    expect(sug1.auto_applied).toBe(false);

    // Ticket category must remain null until agent clicks Apply
    const ticketBeforeApply = await request(server())
      .get(`/api/v1/tickets/${t1.ticket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((ticketBeforeApply.body as ApiSuccess<TicketResponse>).data.category_id).toBeNull();

    // 2. Agent applies suggestion -> ticket updated + status becomes applied
    const appliedRes = await request(server())
      .post(`/api/v1/tickets/${t1.ticket.id}/suggestion/apply`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((appliedRes.body as ApiSuccess<TicketSuggestionResponse>).data.status).toBe('applied');

    const ticketAfterApply = await request(server())
      .get(`/api/v1/tickets/${t1.ticket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((ticketAfterApply.body as ApiSuccess<TicketResponse>).data.category_id).toBe(
      billingCat.id,
    );
    expect((ticketAfterApply.body as ApiSuccess<TicketResponse>).data.priority).toBe('high');

    // 3. Switch to LLM provider + auto_apply mode with threshold 0.85
    await request(server())
      .put('/api/v1/app-settings/ai.classifier_provider')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ value: 'llm' })
      .expect(200);
    await request(server())
      .put('/api/v1/app-settings/ai.classifier_mode')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ value: 'auto_apply' })
      .expect(200);
    await request(server())
      .put('/api/v1/app-settings/ai.auto_apply_threshold')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ value: 0.85 })
      .expect(200);

    // Ticket 2 contains PII -> LLM prompt MUST redact email and phone, and auto-apply category+priority!
    capturedLlmRequests.length = 0;
    const t2 = await ticketsService.createTicketForVisitor({
      contactId,
      channelId,
      subject: 'Hoàn tiền khẩn cấp cho minh.secret@example.com',
      message: 'Gọi tôi ở số 0909-123-456 để hoàn tiền ngay!',
    });

    expect(capturedLlmRequests).toHaveLength(1);
    expect(capturedLlmRequests[0]?.userPrompt).not.toContain('minh.secret@example.com');
    expect(capturedLlmRequests[0]?.userPrompt).not.toContain('0909-123-456');
    expect(capturedLlmRequests[0]?.userPrompt).toContain('[EMAIL]');
    expect(capturedLlmRequests[0]?.userPrompt).toContain('[NUMBER]');

    const sug2Res = await request(server())
      .get(`/api/v1/tickets/${t2.ticket.id}/suggestion`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const sug2 = (sug2Res.body as ApiSuccess<TicketSuggestionResponse>).data;
    expect(sug2.provider).toBe('llm');
    expect(sug2.auto_applied).toBe(true);
    expect(sug2.status).toBe('applied');

    const t2After = await request(server())
      .get(`/api/v1/tickets/${t2.ticket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((t2After.body as ApiSuccess<TicketResponse>).data.category_id).toBe(billingCat.id);
    expect((t2After.body as ApiSuccess<TicketResponse>).data.priority).toBe('urgent');

    // 4. Second LLM call within 1 minute hits LLM_MAX_CALLS_PER_MIN=1 -> gracefully falls back to keyword!
    const t3 = await ticketsService.createTicketForVisitor({
      contactId,
      channelId,
      subject: 'Hóa đơn cần hỗ trợ',
      message: 'Kiểm tra giúp thanh toán.',
    });
    const sug3Res = await request(server())
      .get(`/api/v1/tickets/${t3.ticket.id}/suggestion`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((sug3Res.body as ApiSuccess<TicketSuggestionResponse>).data.provider).toBe('keyword');
  });
});
