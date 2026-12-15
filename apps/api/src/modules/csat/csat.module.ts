import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ChannelsModule } from '../channels';
import { ContactsModule } from '../contacts';
import { TicketsModule } from '../tickets';
import { WidgetModule } from '../widget';
import { CsatService } from './application/csat.service';
import { CSAT_RESPONSE_REPOSITORY } from './domain/csat-response.repository';
import { CsatResponseMongoRepository } from './infrastructure/csat-response.mongo-repository';
import {
  CsatResponseDocument,
  CsatResponseSchema,
} from './infrastructure/schemas/csat-response.schema';
import { CsatController } from './presentation/csat.controller';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: CsatResponseDocument.name, schema: CsatResponseSchema }]),
    ChannelsModule,
    ContactsModule,
    TicketsModule,
    WidgetModule,
  ],
  controllers: [CsatController],
  providers: [
    {
      provide: CSAT_RESPONSE_REPOSITORY,
      useClass: CsatResponseMongoRepository,
    },
    CsatService,
  ],
  exports: [CSAT_RESPONSE_REPOSITORY, CsatService],
})
export class CsatModule {}
