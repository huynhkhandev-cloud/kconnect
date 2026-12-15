import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ChannelsModule } from '../channels';
import { ContactsModule } from '../contacts';
import { NotificationsModule } from '../notifications';
import { RoutingModule } from '../routing';
import { TeamsModule } from '../teams';
import { TicketsModule } from '../tickets';
import { UsersModule } from '../users';
import { ActionExecutorsService } from './application/action-executors.service';
import { AutomationEngineService } from './application/automation-engine.service';
import { AutomationRulesService } from './application/automation-rules.service';
import { TicketIdleJob } from './application/ticket-idle.job';
import {
  AUTOMATION_RULE_REPOSITORY,
  AUTOMATION_RUN_REPOSITORY,
} from './domain/automation-rule.repository';
import { AutomationRuleMongoRepository } from './infrastructure/automation-rule.mongo-repository';
import { AutomationRunMongoRepository } from './infrastructure/automation-run.mongo-repository';
import {
  AutomationRuleDocument,
  AutomationRuleSchema,
} from './infrastructure/schemas/automation-rule.schema';
import {
  AutomationRunDocument,
  AutomationRunSchema,
} from './infrastructure/schemas/automation-run.schema';
import { AutomationRulesController } from './presentation/automation-rules.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AutomationRuleDocument.name, schema: AutomationRuleSchema },
      { name: AutomationRunDocument.name, schema: AutomationRunSchema },
    ]),
    TicketsModule,
    RoutingModule,
    ChannelsModule,
    ContactsModule,
    TeamsModule,
    UsersModule,
    NotificationsModule,
  ],
  controllers: [AutomationRulesController],
  providers: [
    {
      provide: AUTOMATION_RULE_REPOSITORY,
      useClass: AutomationRuleMongoRepository,
    },
    {
      provide: AUTOMATION_RUN_REPOSITORY,
      useClass: AutomationRunMongoRepository,
    },
    ActionExecutorsService,
    AutomationRulesService,
    AutomationEngineService,
    TicketIdleJob,
  ],
  exports: [
    AUTOMATION_RULE_REPOSITORY,
    AUTOMATION_RUN_REPOSITORY,
    AutomationRulesService,
    AutomationEngineService,
    TicketIdleJob,
  ],
})
export class AutomationModule {}
