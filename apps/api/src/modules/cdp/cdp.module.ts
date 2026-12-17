import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BillingModule } from '../billing';
import { CdpService } from './application/cdp.service';
import { CDP_AI_REPAIR_PORT } from './domain/cdp-ai-repair.port';
import { CDP_REPOSITORY } from './domain/cdp.repository';
import { CdpAiRepairAdapter } from './infrastructure/llm/cdp-ai-repair.adapter';
import { CdpMongoRepository } from './infrastructure/persistence/cdp.mongo-repository';
import {
  CdpCleanRecordSchema,
  CdpCleanRecordSchemaModel,
  CdpConsentSchema,
  CdpConsentSchemaModel,
  CdpCustomerIdentitySchema,
  CdpCustomerIdentitySchemaModel,
  CdpCustomerSchema,
  CdpCustomerSchemaModel,
  CdpFieldDefSchema,
  CdpFieldDefSchemaModel,
  CdpImportBatchSchema,
  CdpImportBatchSchemaModel,
  CdpRawRecordSchema,
  CdpRawRecordSchemaModel,
  CdpSegmentSchema,
  CdpSegmentSchemaModel,
} from './infrastructure/schemas/cdp.schema';
import { CdpController } from './presentation/cdp.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: CdpFieldDefSchemaModel.name, schema: CdpFieldDefSchema },
      { name: CdpImportBatchSchemaModel.name, schema: CdpImportBatchSchema },
      { name: CdpRawRecordSchemaModel.name, schema: CdpRawRecordSchema },
      { name: CdpCleanRecordSchemaModel.name, schema: CdpCleanRecordSchema },
      { name: CdpCustomerSchemaModel.name, schema: CdpCustomerSchema },
      { name: CdpCustomerIdentitySchemaModel.name, schema: CdpCustomerIdentitySchema },
      { name: CdpConsentSchemaModel.name, schema: CdpConsentSchema },
      { name: CdpSegmentSchemaModel.name, schema: CdpSegmentSchema },
    ]),
    BillingModule,
  ],
  controllers: [CdpController],
  providers: [
    { provide: CDP_REPOSITORY, useClass: CdpMongoRepository },
    { provide: CDP_AI_REPAIR_PORT, useClass: CdpAiRepairAdapter },
    CdpService,
  ],
  exports: [CdpService, CDP_REPOSITORY],
})
export class CdpModule {}
