import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { KbArticleDto, KbCategoryDto, KbPublicSuggestItem } from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';

const TEST_ENC_KEY = Buffer.alloc(32, 0x3b).toString('base64');

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('S4.5 Knowledge Base Controller (integration)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let adminToken: string;
  let agentToken: string;

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();

    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongoCtx.uri;
    process.env.MONGODB_DB_NAME = mongoCtx.dbName;
    process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
    process.env.APP_ENCRYPTION_KEY = TEST_ENC_KEY;
    process.env.DASHBOARD_URL = 'https://help.kconnect.test';
    process.env.ENABLE_SCHEDULED_JOBS = 'false';
    process.env.LOG_LEVEL = 'silent';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();

    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasherService);
    const passwordHash = await hasher.hash('StrongPass123!');

    await userRepo.create({
      email: 'kb-admin@kconnect.test',
      passwordHash,
      fullName: 'KB Admin',
      role: 'admin',
      status: 'active',
    });
    await userRepo.create({
      email: 'kb-agent@kconnect.test',
      passwordHash,
      fullName: 'KB Agent',
      role: 'agent',
      status: 'active',
    });

    const loginAdmin = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'kb-admin@kconnect.test', password: 'StrongPass123!' })
      .expect(200);
    adminToken = (loginAdmin.body as ApiSuccess<{ access_token: string }>).data.access_token;

    const loginAgent = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'kb-agent@kconnect.test', password: 'StrongPass123!' })
      .expect(200);
    agentToken = (loginAgent.body as ApiSuccess<{ access_token: string }>).data.access_token;
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('sanitizes XSS, enforces draft isolation on public routes, and returns relevant suggestions', async () => {
    await request(server())
      .post('/api/v1/kb/categories')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ name: 'Billing' })
      .expect(403);

    const catRes = await request(server())
      .post('/api/v1/kb/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Thanh toán & Hóa đơn', description: 'Hướng dẫn hóa đơn và hoàn tiền' })
      .expect(201);
    const catBody = (catRes.body as ApiSuccess<KbCategoryDto>).data;
    const categoryId = catBody.id;
    expect(catBody.slug).toBe('thanh-toan-hoa-don');

    const draftRes = await request(server())
      .post('/api/v1/kb/articles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Hướng dẫn xuất hóa đơn VAT',
        category_id: categoryId,
        status: 'draft',
        locale: 'vi',
        tags: ['billing', 'vat', 'invoice'],
        body_markdown:
          '# Xuất hóa đơn\n<script>alert(1)</script>\nXem [tại đây](javascript:alert(1)) hoặc truy cập cài đặt thanh toán.',
      })
      .expect(201);

    const draftData = (draftRes.body as ApiSuccess<KbArticleDto>).data;
    const articleId = draftData.id;
    const slug = draftData.slug;
    expect(draftData.body_markdown).not.toContain('<script');
    expect(draftData.body_markdown).not.toContain('javascript:');
    expect(draftData.public_url).toBe(`https://help.kconnect.test/help/${slug}`);

    await request(server()).get(`/api/v1/kb/public/articles/${slug}`).expect(404);

    await request(server())
      .patch(`/api/v1/kb/articles/${articleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'published' })
      .expect(200);

    await request(server())
      .post('/api/v1/kb/articles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Đặt lại mật khẩu đăng nhập',
        status: 'published',
        locale: 'vi',
        tags: ['auth', 'password'],
        body_markdown: 'Chọn Quên mật khẩu trên màn hình đăng nhập.',
      })
      .expect(201);

    const pubRes = await request(server()).get(`/api/v1/kb/public/articles/${slug}`).expect(200);
    const pubData = (pubRes.body as ApiSuccess<KbArticleDto>).data;
    expect(pubData.view_count).toBe(1);
    expect(pubData.category_slug).toBe('thanh-toan-hoa-don');

    const voteRes = await request(server())
      .post(`/api/v1/kb/public/articles/${slug}/helpful`)
      .send({ helpful: true })
      .expect(201);
    const voteData = (
      voteRes.body as ApiSuccess<{ slug: string; helpful_yes: number; helpful_no: number }>
    ).data;
    expect(voteData.helpful_yes).toBe(1);

    const suggestRes = await request(server())
      .get('/api/v1/kb/public/suggest')
      .query({ q: 'tôi cần xuất hóa đơn vat', locale: 'vi', limit: 3 })
      .expect(200);
    const suggestData = (suggestRes.body as ApiSuccess<KbPublicSuggestItem[]>).data;
    expect(suggestData.length).toBeGreaterThanOrEqual(1);
    expect(suggestData[0]?.slug).toBe(slug);
  });
});
