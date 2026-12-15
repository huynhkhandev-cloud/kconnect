import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ContactsModule } from '../contacts';
import { SettingsModule } from '../settings';
import { TicketsModule } from '../tickets';
import { SlaEngineService } from './application/sla-engine.service';
import { SlaEvaluatorJob } from './application/sla-evaluator.job';
import { SlaPoliciesService } from './application/sla-policies.service';
import { SLA_POLICY_REPOSITORY } from './domain/sla-policy.repository';
import { SlaPolicyMongoRepository } from './infrastructure/sla-policy.mongo-repository';
import { SlaPolicy, SlaPolicySchema } from './infrastructure/sla-policy.schema';
import { SlaPoliciesController } from './presentation/sla-policies.controller';

@Module({
  imports: [
    ContactsModule,
    SettingsModule,
    TicketsModule,
    MongooseModule.forFeature([{ name: SlaPolicy.name, schema: SlaPolicySchema }]),
  ],
  controllers: [SlaPoliciesController],
  providers: [
    SlaPolicyMongoRepository,
    {
      provide: SLA_POLICY_REPOSITORY,
      useExisting: SlaPolicyMongoRepository,
    },
    SlaPoliciesService,
    SlaEngineService,
    SlaEvaluatorJob,
  ],
  exports: [SLA_POLICY_REPOSITORY, SlaPoliciesService, SlaEngineService, SlaEvaluatorJob],
})
export class SlaModule {}
