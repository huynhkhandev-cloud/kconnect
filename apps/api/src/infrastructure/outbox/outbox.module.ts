import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { JOB_SCHEDULER_PORT } from '../../common/jobs/job-scheduler.port';
import { InProcessJobSchedulerAdapter } from '../jobs/in-process-job-scheduler.adapter';
import { OutboxRelayJob } from './outbox-relay.job';
import { OutboxService } from './outbox.service';
import {
  DomainEventOutboxDocument,
  DomainEventOutboxSchema,
} from './schemas/domain-event-outbox.schema';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DomainEventOutboxDocument.name, schema: DomainEventOutboxSchema },
    ]),
  ],
  providers: [
    OutboxService,
    OutboxRelayJob,
    InProcessJobSchedulerAdapter,
    {
      provide: JOB_SCHEDULER_PORT,
      useExisting: InProcessJobSchedulerAdapter,
    },
  ],
  exports: [OutboxService, OutboxRelayJob, JOB_SCHEDULER_PORT],
})
export class OutboxModule {}
