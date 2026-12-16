import { randomBytes } from 'node:crypto';
import { Body, Controller, Get, INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { z } from 'zod';
import { AppModule } from '../../app.module';
import { configureApplication } from '../../bootstrap.util';
import { Public } from '../auth/auth.decorator';
import { PLATFORM_POLICY } from '../config/platform-policy.port';
import { AppConfigService } from '../config/app-config.service';
import { AppError } from '../errors/app-error.util';
import { ZodValidationPipe } from '../http/zod-validation.pipe';
import { READINESS_PROBE, type ReadinessProbe } from './readiness.port';
import { SystemController } from './system.controller';

const testBodySchema = z
  .object({
    name: z.string().min(2),
  })
  .strict();

@Controller('test-probe')
@Public()
class TestProbeController {
  @Get('ping')
  ping() {
    return { pong: true };
  }

  @Post('validate')
  validate(@Body(new ZodValidationPipe(testBodySchema)) body: z.infer<typeof testBodySchema>) {
    return body;
  }
}

function setTestEnv(overrides: Record<string, string> = {}): () => void {
  const prev: Record<string, string | undefined> = {};
  const next: Record<string, string> = {
    NODE_ENV: 'test',
    PORT: '4000',
    API_PUBLIC_URL: 'http://localhost:4000',
    DASHBOARD_URL: 'http://localhost:3000',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/kconnect_test',
    MONGODB_DB_NAME: 'kconnect_test',
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
    APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    RATE_LIMIT_GENERAL_PER_MIN: '3',
    LOG_LEVEL: 'silent',
    TRUST_PROXY: 'true',
    ENABLE_SCHEDULED_JOBS: 'false',
    ...overrides,
  };

  for (const [k, v] of Object.entries(next)) {
    prev[k] = process.env[k];
    process.env[k] = v;
  }

  return () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  };
}

describe('NFR-OBS-002 / T0.4.5 & T0.4.6 SystemController, security headers, and throttling', () => {
  describe('unit checks on SystemController', () => {
    const mockConfig = {
      get: (key: string) => {
        if (key === 'NODE_ENV') return 'test';
        if (key === 'REDIS_URL') return undefined;
        return undefined;
      },
    } as unknown as AppConfigService;

    it('returns ok for health and version', () => {
      const controller = new SystemController(mockConfig);
      expect(controller.getHealth()).toEqual({ status: 'ok' });
      expect(controller.getVersion()).toEqual({
        name: 'kconnect-api',
        version: '0.1.0',
        environment: 'test',
      });
    });

    it('returns 503 AppError when MongoDB is unreachable or probe is missing', async () => {
      const noProbeController = new SystemController(mockConfig);
      await expect(noProbeController.getReady()).rejects.toMatchObject({
        code: 'service_unavailable',
        statusCode: 503,
      });

      const downProbe: ReadinessProbe = {
        check: () => Promise.resolve({ mongodb: 'down', redis: 'disabled' }),
      };
      const downController = new SystemController(mockConfig, downProbe);
      await expect(downController.getReady()).rejects.toBeInstanceOf(AppError);
    });

    it('returns ok when MongoDB probe reports up', async () => {
      const upProbe: ReadinessProbe = {
        check: () => Promise.resolve({ mongodb: 'up', redis: 'disabled' }),
      };
      const controller = new SystemController(mockConfig, upProbe);
      await expect(controller.getReady()).resolves.toEqual({
        status: 'ok',
        checks: { mongodb: 'up', redis: 'disabled' },
      });
    });
  });

  describe('HTTP integration (helmet, CORS, throttler, validation, OpenAPI, readiness)', () => {
    let app: INestApplication<App>;
    let restoreEnv: () => void;
    let mongoUp = true;

    beforeAll(async () => {
      restoreEnv = setTestEnv();
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
        controllers: [TestProbeController],
      })
        .overrideProvider(PLATFORM_POLICY)
        .useValue({ policy: () => Promise.resolve({ maintenance_mode: false }) })
        .overrideProvider(READINESS_PROBE)
        .useValue({
          check: () =>
            Promise.resolve({
              mongodb: mongoUp ? 'up' : 'down',
              redis: 'disabled',
            }),
        } satisfies ReadinessProbe)
        .compile();

      app = moduleRef.createNestApplication({ bodyParser: false });
      configureApplication(app);
      await app.init();
    });

    afterAll(async () => {
      await app.close();
      restoreEnv();
    });

    it('serves /api/v1/health with envelope, X-Request-Id, and Helmet headers', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/health')
        .set('X-Request-Id', 'req-health-0001')
        .set('Origin', 'http://localhost:3000')
        .expect(200);

      expect(res.headers['x-request-id']).toBe('req-health-0001');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
      expect(res.body).toEqual({
        success: true,
        data: { status: 'ok' },
        error: null,
        meta: { request_id: 'req-health-0001' },
      });
    });

    it('rejects disallowed CORS origins', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/health')
        .set('Origin', 'https://evil.example.com')
        .expect(200);

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('returns 200 on /api/v1/ready when Mongo is up and 503 when Mongo is down', async () => {
      mongoUp = true;
      const okRes = await request(app.getHttpServer()).get('/api/v1/ready').expect(200);
      expect(okRes.body).toMatchObject({
        success: true,
        data: { status: 'ok', checks: { mongodb: 'up', redis: 'disabled' } },
      });

      mongoUp = false;
      const failRes = await request(app.getHttpServer()).get('/api/v1/ready').expect(503);
      expect(failRes.body).toMatchObject({
        success: false,
        data: null,
        error: {
          code: 'service_unavailable',
          details: [{ field: 'mongodb', issue: 'unreachable' }],
        },
      });
      mongoUp = true;
    });

    it('serves /api/v1/version and /api/docs-json outside production', async () => {
      const verRes = await request(app.getHttpServer()).get('/api/v1/version').expect(200);
      expect(verRes.body).toMatchObject({
        success: true,
        data: { name: 'kconnect-api', version: '0.1.0', environment: 'test' },
      });

      const docRes = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
      expect((docRes.body as { openapi: string }).openapi).toBe('3.1.0');
    });

    it('validates payloads strictly with ZodValidationPipe and enforces 429 rate limiting', async () => {
      const invalidRes = await request(app.getHttpServer())
        .post('/api/v1/test-probe/validate')
        .send({ name: 'a', extra: true })
        .expect(400);

      expect(invalidRes.body).toMatchObject({
        success: false,
        data: null,
        error: {
          code: 'validation_failed',
          details: expect.arrayContaining([
            expect.objectContaining({ field: 'name' }),
            { field: 'extra', issue: 'unknown field is not allowed' },
          ]) as unknown[],
        },
      });

      // Limit is 3 requests/min per route in test env; 3 succeed, 4th returns 429
      await request(app.getHttpServer()).get('/api/v1/test-probe/ping').expect(200);
      await request(app.getHttpServer()).get('/api/v1/test-probe/ping').expect(200);
      await request(app.getHttpServer()).get('/api/v1/test-probe/ping').expect(200);
      const throttled = await request(app.getHttpServer())
        .get('/api/v1/test-probe/ping')
        .expect(429);

      expect(throttled.body).toMatchObject({
        success: false,
        data: null,
        error: { code: 'rate_limited' },
      });
    });
  });
});
