import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ChannelsModule } from '../channels';
import { AuditModule } from '../audit';
import { KbService } from './application/kb.service';
import { KB_REPOSITORY } from './domain/kb.repository';
import { KbMongoRepository } from './infrastructure/kb.mongo-repository';
import {
  ArticleCategoryDocument,
  ArticleCategorySchema,
} from './infrastructure/schemas/article-category.schema';
import { ArticleDocument, ArticleSchema } from './infrastructure/schemas/article.schema';
import { KbController } from './presentation/kb.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ArticleCategoryDocument.name, schema: ArticleCategorySchema },
      { name: ArticleDocument.name, schema: ArticleSchema },
    ]),
    AuditModule,
    ChannelsModule,
  ],
  controllers: [KbController],
  providers: [
    KbService,
    {
      provide: KB_REPOSITORY,
      useClass: KbMongoRepository,
    },
  ],
  exports: [KbService],
})
export class KbModule {}
