import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ChannelsModule } from '../channels';
import { ContactsModule } from '../contacts';
import { SettingsModule } from '../settings';
import { TeamsModule } from '../teams';
import { TicketsModule } from '../tickets';
import { UsersModule } from '../users';
import { AssignmentStrategiesService } from './application/assignment-strategies.service';
import { LoadReconcilerJob } from './application/load-reconciler.job';
import { QueueDrainerJob } from './application/queue-drainer.job';
import { RoutingOrchestratorService } from './application/routing-orchestrator.service';
import { RoutingRulesService } from './application/routing-rules.service';
import { ROUTING_RULE_REPOSITORY } from './domain/routing-rule.repository';
import { RoutingRuleMongoRepository } from './infrastructure/routing-rule.mongo-repository';
import { RoutingRule, RoutingRuleSchema } from './infrastructure/routing-rule.schema';
import { RoutingRulesController } from './presentation/routing-rules.controller';

@Module({
  imports: [
    ChannelsModule,
    ContactsModule,
    SettingsModule,
    TeamsModule,
    TicketsModule,
    UsersModule,
    MongooseModule.forFeature([{ name: RoutingRule.name, schema: RoutingRuleSchema }]),
  ],
  controllers: [RoutingRulesController],
  providers: [
    RoutingRuleMongoRepository,
    {
      provide: ROUTING_RULE_REPOSITORY,
      useExisting: RoutingRuleMongoRepository,
    },
    AssignmentStrategiesService,
    RoutingRulesService,
    RoutingOrchestratorService,
    QueueDrainerJob,
    LoadReconcilerJob,
  ],
  exports: [
    ROUTING_RULE_REPOSITORY,
    AssignmentStrategiesService,
    RoutingRulesService,
    RoutingOrchestratorService,
    QueueDrainerJob,
    LoadReconcilerJob,
  ],
})
export class RoutingModule {}
