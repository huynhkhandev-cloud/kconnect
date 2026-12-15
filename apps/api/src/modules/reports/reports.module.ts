import { Module } from '@nestjs/common';
import { ReportsService } from './application/reports.service';
import { REPORTS_REPOSITORY } from './domain/reports.repository';
import { ReportsMongoRepository } from './infrastructure/reports.mongo-repository';
import { ReportsController } from './presentation/reports.controller';

@Module({
  controllers: [ReportsController],
  providers: [
    ReportsService,
    {
      provide: REPORTS_REPOSITORY,
      useClass: ReportsMongoRepository,
    },
  ],
  exports: [ReportsService],
})
export class ReportsModule {}
