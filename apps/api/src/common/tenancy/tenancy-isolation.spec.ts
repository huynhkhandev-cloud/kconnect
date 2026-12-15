import { randomBytes } from 'node:crypto';
import {
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  MiddlewareConsumer,
  Module,
  NestModule,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Schema, Types, type Model } from 'mongoose';
import request from 'supertest';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../test/helpers/mongo-replset.util';
import { AuthGuard } from '../auth/auth.guard';
import { signAccessToken } from '../auth/jwt-token.util';
import { AppConfigService } from '../config/app-config.service';
import { AppError } from '../errors/app-error.util';
import { AppExceptionFilter } from '../errors/app-exception.filter';
import {
  TenantScopedRepository,
  type TenantScopedDocumentBase,
} from '../../infrastructure/database/tenant-scoped.repository';
import { tenantScopedPlugin } from '../../infrastructure/database/tenant-scoped.util';
import { PlatformScope, type PlatformScopeAuditEntry } from './platform-scope.util';
import { TenantContextMiddleware } from './tenant-context.middleware';
import {
  TenantContext,
  runInWorkspaceJob,
  runWithEventTenantContext,
  runWithSocketTenantContext,
} from './tenant-context.util';

interface SampleItemDoc extends TenantScopedDocumentBase {
  title: string;
  category: string;
}

class SampleItemRepository extends TenantScopedRepository<SampleItemDoc> {
  constructor(model: Model<SampleItemDoc>) {
    super(model);
  }
}

@Injectable()
class SampleTenantService {
  constructor(private readonly repo: SampleItemRepository) {}

  async list() {
    return this.repo.findScoped();
  }

  async getById(id: string) {
    const doc = await this.repo.findByIdScoped(id);
    if (!doc) {
      throw new AppError('not_found', 'Item not found');
    }
    return { id: String(doc._id), title: doc.title, workspace_id: String(doc.workspace_id) };
  }

  async create(body: Record<string, unknown>) {
    const doc = await this.repo.createScoped({
      ...body,
      title: typeof body.title === 'string' ? body.title : 'Untitled',
      category: typeof body.category === 'string' ? body.category : 'general',
    });
    return { id: String(doc._id), title: doc.title, workspace_id: String(doc.workspace_id) };
  }

  async update(id: string, body: Record<string, unknown>) {
    const doc = await this.repo.findOneAndUpdateScoped(
      { _id: new Types.ObjectId(id) },
      { $set: body },
    );
    if (!doc) {
      throw new AppError('not_found', 'Item not found');
    }
    return { id: String(doc._id), title: doc.title, workspace_id: String(doc.workspace_id) };
  }

  async remove(id: string) {
    const res = await this.repo.deleteOneScoped({ _id: new Types.ObjectId(id) });
    if (res.deletedCount === 0) {
      throw new AppError('not_found', 'Item not found');
    }
    return { deleted: true };
  }
}

@Controller('tenant-items')
class SampleTenantController {
  constructor(private readonly service: SampleTenantService) {}

  @Get()
  list() {
    return this.service.list();
  }

  @Get(':id')
  getOne(@Param('id') id: string) {
    return this.service.getById(id);
  }

  @Post()
  create(@Body() body: Record<string, unknown>) {
    return this.service.create(body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.service.update(id, body);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}

describe('S6.1 Tenancy Foundation & Isolation Suite (T6.1.1 - T6.1.5)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let itemModel: Model<SampleItemDoc>;
  let itemRepo: SampleItemRepository;
  const wsA = new Types.ObjectId().toHexString();
  const wsB = new Types.ObjectId().toHexString();
  const jwtSecret = randomBytes(32).toString('hex');

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    const itemSchema = new Schema<SampleItemDoc>(
      {
        title: { type: String, required: true },
        category: { type: String, required: true, default: 'general' },
      },
      {
        collection: 'sample_tenant_items',
        timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
        versionKey: 'version',
      },
    );
    itemSchema.plugin(tenantScopedPlugin);
    itemModel = mongoCtx.connection.model<SampleItemDoc>('SampleTenantItem', itemSchema);
    itemRepo = new SampleItemRepository(itemModel);
  });

  afterAll(async () => {
    PlatformScope.setAuditSink(null);
    if (mongoCtx) {
      await mongoCtx.cleanup();
    }
  });

  beforeEach(async () => {
    PlatformScope.clearRecentEntries();
    await PlatformScope.run('test cleanup before each isolation spec', async () => {
      await itemModel.deleteMany({}).exec();
    });
  });

  describe('T6.1.1 TenantContext AsyncLocalStorage isolation', () => {
    it('throws tenant_context_missing outside a tenant context and restores nested/async boundaries', async () => {
      expect(TenantContext.get()).toBeUndefined();
      expect(() => TenantContext.require()).toThrow(AppError);
      try {
        TenantContext.require();
      } catch (err) {
        expect((err as AppError).code).toBe('tenant_context_missing');
      }

      // Parallel async operations keep separate workspaces isolated
      const [resA, resB] = await Promise.all([
        TenantContext.run({ workspaceId: wsA, source: 'http' }, async () => {
          await new Promise((r) => setTimeout(r, 15));
          return TenantContext.requireWorkspaceId();
        }),
        TenantContext.run({ workspaceId: wsB, source: 'job' }, async () => {
          await new Promise((r) => setTimeout(r, 5));
          return TenantContext.requireWorkspaceId();
        }),
      ]);
      expect(resA).toBe(wsA);
      expect(resB).toBe(wsB);

      // Nested contexts restore parent context cleanly
      TenantContext.run({ workspaceId: wsA, source: 'http' }, () => {
        expect(TenantContext.requireWorkspaceId()).toBe(wsA);
        TenantContext.run({ workspaceId: wsB, source: 'system' }, () => {
          expect(TenantContext.requireWorkspaceId()).toBe(wsB);
        });
        expect(TenantContext.requireWorkspaceId()).toBe(wsA);
      });

      // Event, job, and socket helpers propagate workspace_id cleanly
      expect(
        runWithEventTenantContext({ workspace_id: wsA }, () => TenantContext.require().source),
      ).toBe('event');
      expect(() => runWithEventTenantContext({}, () => 'never')).toThrow(AppError);
      expect(runInWorkspaceJob(wsB, () => TenantContext.require().source)).toBe('job');
      expect(
        runWithSocketTenantContext({ workspaceId: wsA, actorUserId: 'u1', source: 'socket' }, () =>
          TenantContext.getRoomPrefix(),
        ),
      ).toBe(`ws:${wsA}:`);
    });
  });

  describe('T6.1.2 & T6.1.3 TenantScopedRepository, Mongoose plugin & PlatformScope', () => {
    it('enforces strict isolation across find, update, delete, count, aggregate, bulkWrite and blocks mass assignment', async () => {
      // Direct model access without TenantContext or PlatformScope MUST throw
      await expect(itemModel.find({}).exec()).rejects.toMatchObject({
        code: 'tenant_context_missing',
      });
      await expect(itemModel.aggregate([{ $match: {} }]).exec()).rejects.toMatchObject({
        code: 'tenant_context_missing',
      });
      await expect(itemModel.create({ title: 'NoCtx', category: 'a' })).rejects.toMatchObject({
        code: 'tenant_context_missing',
      });

      // Seed A and B; attempt mass-assignment of workspace_id: wsB while running in wsA
      const docA = await TenantContext.run({ workspaceId: wsA, source: 'http' }, () =>
        itemRepo.createScoped({
          title: 'Secret A',
          category: 'billing',
          workspace_id: wsB, // spoofed!
        }),
      );
      expect(String(docA.workspace_id)).toBe(wsA);

      const docB = await TenantContext.run({ workspaceId: wsB, source: 'http' }, () =>
        itemRepo.createScoped({ title: 'Secret B', category: 'billing' }),
      );
      expect(String(docB.workspace_id)).toBe(wsB);

      // Workspace A cannot read, count, aggregate, update, bulkWrite, or delete Workspace B docs
      await TenantContext.run({ workspaceId: wsA, source: 'http' }, async () => {
        expect(await itemRepo.findByIdScoped(String(docB._id))).toBeNull();
        expect(await itemRepo.countScoped()).toBe(1);

        const list = await itemRepo.findScoped({ workspace_id: wsB });
        expect(list).toHaveLength(1);
        expect(String(list[0]!._id)).toBe(String(docA._id));

        const agg = await itemRepo.aggregateScoped<{ _id: string; total: number }>([
          { $group: { _id: '$category', total: { $sum: 1 } } },
        ]);
        expect(agg).toEqual([{ _id: 'billing', total: 1 }]);

        // Direct model aggregate also prepends $match: { workspace_id: wsA }
        const directAgg = await itemModel
          .aggregate<{ title: string }>([{ $project: { title: 1 } }])
          .exec();
        expect(directAgg.map((d) => d.title)).toEqual(['Secret A']);

        // Mass-assignment attempt in update is stripped
        const updatedA = await itemRepo.findOneAndUpdateScoped(
          { _id: docA._id },
          { $set: { title: 'Updated A', workspace_id: new Types.ObjectId(wsB) } },
        );
        expect(updatedA?.title).toBe('Updated A');
        expect(String(updatedA?.workspace_id)).toBe(wsA);

        // Attempting to update or delete docB from wsA affects 0 docs
        const updB = await itemRepo.updateOneScoped(
          { _id: docB._id },
          { $set: { title: 'Hacked B' } },
        );
        expect(updB.matchedCount).toBe(0);

        const delB = await itemRepo.deleteOneScoped({ _id: docB._id });
        expect(delB.deletedCount).toBe(0);

        // bulkWriteScoped also scopes updates/deletes to wsA only
        await itemRepo.bulkWriteScoped([
          { updateOne: { filter: { _id: docB._id }, update: { $set: { title: 'Bulk Hacked' } } } },
          { deleteOne: { filter: { _id: docB._id } } },
        ]);
      });

      // Verify docB is completely untouched via PlatformScope + verify audit sink recorded it
      const auditEntries: PlatformScopeAuditEntry[] = [];
      PlatformScope.setAuditSink({
        record(entry) {
          auditEntries.push(entry);
        },
      });

      await expect(PlatformScope.run('bad', () => 1)).rejects.toMatchObject({
        code: 'validation_failed',
      });

      const allCount = await PlatformScope.run(
        {
          reason: 'Verify cross-tenant integrity in test',
          actorUserId: 'platform-admin-1',
          actorRole: 'super_admin',
          workspaceIds: [wsA, wsB],
        },
        async () => {
          const bCheck = await itemModel.findById(docB._id).exec();
          expect(bCheck?.title).toBe('Secret B');
          return itemModel.countDocuments({}).exec();
        },
      );

      expect(allCount).toBe(2);
      expect(auditEntries).toHaveLength(1);
      expect(auditEntries[0]).toMatchObject({
        reason: 'Verify cross-tenant integrity in test',
        actorUserId: 'platform-admin-1',
        actorRole: 'super_admin',
        outcome: 'success',
      });
    });
  });

  describe('T6.1.5 Table-driven HTTP route & socket room isolation', () => {
    it('returns 404 for every route when workspace A token accesses workspace B ids, and ignores spoofed workspace_id', async () => {
      @Module({
        controllers: [SampleTenantController],
        providers: [
          Reflector,
          {
            provide: AppConfigService,
            useValue: {
              get: (key: string) => (key === 'JWT_ACCESS_SECRET' ? jwtSecret : undefined),
            },
          },
          { provide: SampleItemRepository, useValue: itemRepo },
          SampleTenantService,
          { provide: APP_GUARD, useClass: AuthGuard },
          { provide: APP_FILTER, useClass: AppExceptionFilter },
        ],
      })
      class TestTenantHttpModule implements NestModule {
        configure(consumer: MiddlewareConsumer) {
          consumer.apply(TenantContextMiddleware).forRoutes('*');
        }
      }

      const mod = await Test.createTestingModule({
        imports: [TestTenantHttpModule],
      }).compile();
      const app = mod.createNestApplication();
      await app.init();

      try {
        const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
        const tokenA = signAccessToken({
          userId: new Types.ObjectId().toHexString(),
          role: 'admin',
          sid: 'sess-a',
          workspaceId: wsA,
          workspaceRole: 'owner',
          secret: jwtSecret,
          ttlSeconds: 900,
        });
        const tokenB = signAccessToken({
          userId: new Types.ObjectId().toHexString(),
          role: 'admin',
          sid: 'sess-b',
          workspaceId: wsB,
          workspaceRole: 'owner',
          secret: jwtSecret,
          ttlSeconds: 900,
        });

        // Workspace B creates a resource
        const createdB = await request(httpServer)
          .post('/tenant-items')
          .set('Authorization', `Bearer ${tokenB}`)
          .send({ title: 'B-Only Record', category: 'ops' })
          .expect(201);
        const itemBId = (createdB.body as { id: string }).id;

        // Workspace A creates a resource with spoofed workspace_id=wsB in body & query
        const createdA = await request(httpServer)
          .post(`/tenant-items?workspace_id=${wsB}`)
          .set('Authorization', `Bearer ${tokenA}`)
          .send({ title: 'A Record', workspace_id: wsB })
          .expect(201);
        expect((createdA.body as { workspace_id: string }).workspace_id).toBe(wsA);

        // Table-driven cross-tenant route isolation matrix (always 404, never 200 or 403)
        const crossTenantCases: Array<{
          method: 'get' | 'patch' | 'delete';
          path: string;
          body?: Record<string, unknown>;
        }> = [
          { method: 'get', path: `/tenant-items/${itemBId}` },
          { method: 'patch', path: `/tenant-items/${itemBId}`, body: { title: 'Tampered' } },
          { method: 'delete', path: `/tenant-items/${itemBId}` },
        ];

        for (const testCase of crossTenantCases) {
          const req = request(httpServer)
            [testCase.method](testCase.path)
            .set('Authorization', `Bearer ${tokenA}`);
          if (testCase.body) {
            req.send(testCase.body);
          }
          const res = await req;
          expect(res.status).toBe(404);
        }

        // Socket room prefix isolation check
        const roomA = runWithSocketTenantContext(
          { workspaceId: wsA, source: 'socket' },
          () => `${TenantContext.getRoomPrefix()}ticket:${itemBId}`,
        );
        const roomB = runWithSocketTenantContext(
          { workspaceId: wsB, source: 'socket' },
          () => `${TenantContext.getRoomPrefix()}ticket:${itemBId}`,
        );
        expect(roomA).not.toBe(roomB);
        expect(roomA).toBe(`ws:${wsA}:ticket:${itemBId}`);
        expect(roomB).toBe(`ws:${wsB}:ticket:${itemBId}`);
      } finally {
        await app.close();
      }
    });
  });
});
