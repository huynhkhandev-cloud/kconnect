import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RecordAuditListener } from './application/record-audit.listener';
import { AUDIT_LOG_REPOSITORY } from './domain/audit-log.repository';
import { AuditLogMongoRepository } from './infrastructure/audit-log.mongo-repository';
import { AuditLogDocument, AuditLogSchema } from './infrastructure/schemas/audit-log.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: AuditLogDocument.name, schema: AuditLogSchema }])],
  providers: [
    AuditLogMongoRepository,
    {
      provide: AUDIT_LOG_REPOSITORY,
      useExisting: AuditLogMongoRepository,
    },
    RecordAuditListener,
  ],
  exports: [AUDIT_LOG_REPOSITORY],
})
export class AuditModule {}
