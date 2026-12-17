import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BillingModule } from '../billing';
import { SettingsModule } from '../settings';
import { TicketsModule } from '../tickets';
import { WorkspacesModule } from '../workspaces';
import { AiHubConnectionService } from './application/ai-hub-connection.service';
import { AutoReplyService } from './application/auto-reply.service';
import { KnowledgeDocumentsService } from './application/knowledge-documents.service';
import {
  AI_ANSWER_REPOSITORY,
  AI_SETTINGS_REPOSITORY,
  KNOWLEDGE_DOCUMENT_REPOSITORY,
} from './domain/ai-knowledge.repository';
import { ANSWER_GENERATOR, KNOWLEDGE_PROVIDER } from './domain/knowledge-provider.port';
import { ContextHubKnowledgeProvider } from './infrastructure/context-hub/context-hub.adapter';
import { ContextHubClient } from './infrastructure/context-hub/context-hub.client';
import { LlmAnswerGeneratorAdapter } from './infrastructure/llm/llm-answer-generator.adapter';
import { AiAnswerMongoRepository } from './infrastructure/persistence/ai-answer.mongo-repository';
import { AiSettingsMongoRepository } from './infrastructure/persistence/ai-settings.mongo-repository';
import { KnowledgeDocumentMongoRepository } from './infrastructure/persistence/knowledge-document.mongo-repository';
import { AiAnswerSchema, AiAnswerSchemaModel } from './infrastructure/schemas/ai-answer.schema';
import {
  AiSettingsSchema,
  AiSettingsSchemaModel,
} from './infrastructure/schemas/ai-settings.schema';
import {
  KnowledgeDocumentSchema,
  KnowledgeDocumentSchemaModel,
} from './infrastructure/schemas/knowledge-document.schema';
import { AiKnowledgeController } from './presentation/ai-knowledge.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AiSettingsSchemaModel.name, schema: AiSettingsSchema },
      { name: KnowledgeDocumentSchemaModel.name, schema: KnowledgeDocumentSchema },
      { name: AiAnswerSchemaModel.name, schema: AiAnswerSchema },
    ]),
    BillingModule,
    SettingsModule,
    TicketsModule,
    WorkspacesModule,
  ],
  controllers: [AiKnowledgeController],
  providers: [
    ContextHubClient,
    { provide: AI_SETTINGS_REPOSITORY, useClass: AiSettingsMongoRepository },
    { provide: KNOWLEDGE_DOCUMENT_REPOSITORY, useClass: KnowledgeDocumentMongoRepository },
    { provide: AI_ANSWER_REPOSITORY, useClass: AiAnswerMongoRepository },
    { provide: KNOWLEDGE_PROVIDER, useClass: ContextHubKnowledgeProvider },
    { provide: ANSWER_GENERATOR, useClass: LlmAnswerGeneratorAdapter },
    AiHubConnectionService,
    KnowledgeDocumentsService,
    AutoReplyService,
  ],
  exports: [
    AiHubConnectionService,
    KnowledgeDocumentsService,
    AutoReplyService,
    KNOWLEDGE_PROVIDER,
    ANSWER_GENERATOR,
  ],
})
export class AiKnowledgeModule {}
