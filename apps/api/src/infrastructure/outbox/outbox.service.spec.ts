import { TenantContext, runInWorkspaceJob } from '../../common/tenancy/tenant-context.util';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Model } from 'mongoose';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../test/helpers/mongo-replset.util';
import {
  BullMqJobSchedulerAdapter,
  type BullMqDriverBindings,
} from '../jobs/bullmq-job-scheduler.adapter';
import { InProcessJobSchedulerAdapter } from '../jobs/in-process-job-scheduler.adapter';
import { OutboxService } from './outbox.service';
import {
  DomainEventOutboxDocument,
  DomainEventOutboxSchema,
  type HydratedDomainEventOutboxDocument,
} from './schemas/domain-event-outbox.schema';

describe('T4.9.2 JobScheduler (in-process & BullMQ) + Persistent Domain Event Outbox', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
  });

  afterAll(async () => {
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('persists outbox events across simulated restart, enforces idempotency, and retries failures', async () => {
    const mod1 = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongoCtx.uri, { dbName: mongoCtx.dbName }),
        MongooseModule.forFeature([
          { name: DomainEventOutboxDocument.name, schema: DomainEventOutboxSchema },
        ]),
      ],
      providers: [EventEmitter2, OutboxService],
    }).compile();

    const outbox1 = mod1.get(OutboxService);
    const model1 = mod1.get<Model<HydratedDomainEventOutboxDocument>>(
      getModelToken(DomainEventOutboxDocument.name),
    );
    await model1.syncIndexes();

    const first = await outbox1.enqueue({
      eventId: 'evt_restart_001',
      eventName: 'ticket.created',
      payload: { ticketId: 't-100' },
    });
    expect(first.created).toBe(true);

    // Duplicate eventId is strictly idempotent
    const dupe = await outbox1.enqueue({
      eventId: 'evt_restart_001',
      eventName: 'ticket.created',
      payload: { ticketId: 't-100' },
    });
    expect(dupe.created).toBe(false);
    expect(dupe.record.id).toBe(first.record.id);

    // Simulate process restart by closing instance 1 and booting instance 2 against same MongoDB
    await mod1.close();

    const mod2 = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongoCtx.uri, { dbName: mongoCtx.dbName }),
        MongooseModule.forFeature([
          { name: DomainEventOutboxDocument.name, schema: DomainEventOutboxSchema },
        ]),
      ],
      providers: [EventEmitter2, OutboxService],
    }).compile();

    const outbox2 = mod2.get(OutboxService);
    const delivered: string[] = [];
    let shouldFail = true;

    // First relay attempt fails -> schedules backoff retry
    const firstAttempt = await outbox2.relayPendingBatch(new Date(), 10, async (rec) => {
      if (shouldFail) {
        shouldFail = false;
        return Promise.reject(new Error('Transient downstream error'));
      }
      delivered.push(rec.eventId);
      return Promise.resolve();
    });
    expect(firstAttempt).toEqual({ published: 0, failed: 1 });

    // Second relay attempt after backoff window succeeds -> marked published
    const future = new Date(Date.now() + 30_000);
    const secondAttempt = await outbox2.relayPendingBatch(future, 10, async (rec) => {
      delivered.push(rec.eventId);
      return Promise.resolve();
    });
    expect(secondAttempt).toEqual({ published: 1, failed: 0 });
    expect(delivered).toEqual(['evt_restart_001']);

    // Subsequent relay is a no-op (exactly-once)
    const thirdAttempt = await outbox2.relayPendingBatch(new Date(Date.now() + 60_000), 10);
    expect(thirdAttempt).toEqual({ published: 0, failed: 0 });

    const finalRecord = await outbox2.findByEventId('evt_restart_001');
    expect(finalRecord?.status).toBe('published');
    expect(finalRecord?.attempts).toBe(2);

    await mod2.close();
  });

  it('deduplicates jobIds in InProcessJobSchedulerAdapter and maps prefix/options in BullMqJobSchedulerAdapter', async () => {
    const inProc = new InProcessJobSchedulerAdapter();
    const seen: string[] = [];
    inProc.registerWorker<{ code: string }>('sla', async (job) => {
      seen.push(`${job.id}:${job.payload.code}`);
      return Promise.resolve();
    });

    const r1 = await inProc.enqueueOnce('sla', 'job-1', { code: 'KC-1' });
    const r2 = await inProc.enqueueOnce('sla', 'job-1', { code: 'KC-1' });
    expect(r1.enqueued).toBe(true);
    expect(r2.enqueued).toBe(false);
    expect(seen).toEqual(['job-1:KC-1']);
    await inProc.close();

    const added: Array<{ queue: string; prefix: string; jobId?: string }> = [];
    const bindings: BullMqDriverBindings = {
      createQueue: (queueName, prefix) => ({
        add: async (_name, _data, opts) => {
          added.push({ queue: queueName, prefix, jobId: opts?.jobId });
          return Promise.resolve();
        },
        close: async () => Promise.resolve(),
      }),
      createWorker: () => ({ close: async () => Promise.resolve() }),
    };

    const bull = new BullMqJobSchedulerAdapter('kconnect:prod:', bindings);
    expect(bull.getDriverName()).toBe('bullmq');
    await bull.enqueueOnce('outbox', 'evt_99', { ok: true }, { attempts: 5 });
    expect(added).toEqual([{ queue: 'outbox', prefix: 'kconnect:prod:', jobId: 'evt_99' }]);
    await bull.close();
  });
  it('keeps scoped job ids independent across both scheduler drivers and restores the worker context', async () => {
    const queued: { id?: string; data: unknown }[] = [];
    let worker!: (job: { id?: string; data: unknown }) => Promise<void>;
    const close = () => Promise.resolve();
    const bull = new BullMqJobSchedulerAdapter('test:', {
      createQueue: () => ({
        add: (_name, data, options) => Promise.resolve(queued.push({ id: options?.jobId, data })),
        close,
      }),
      createWorker: (_name, _prefix, handler) => {
        worker = handler;
        return { close };
      },
    });
    const inProcess = new InProcessJobSchedulerAdapter();
    for (const driver of [inProcess, bull]) {
      const visits: string[] = [];
      driver.registerWorker<{ text: string }>('mail', (job) => {
        visits.push([TenantContext.requireWorkspaceId(), job.id, job.payload.text].join('/'));
        return Promise.resolve();
      });
      for (const id of ['first', 'second'])
        await runInWorkspaceJob(id, () => driver.enqueueOnce('mail', 'shared', { text: 'body' }));
      for (const job of queued) await worker(job);
      expect(visits).toEqual(['first/shared/body', 'second/shared/body']);
      expect(TenantContext.get()).toBeUndefined();
      await driver.close();
    }
    expect(queued[0]?.id).not.toEqual(queued[1]?.id);
  });
});
