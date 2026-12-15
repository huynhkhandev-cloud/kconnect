import { Global, Module } from '@nestjs/common';
import { ErrorTrackerService } from './error-tracker.service';
import { MetricsController } from './metrics.controller';
import { MetricsMiddleware } from './metrics.middleware';
import { MetricsService } from './metrics.service';

@Global()
@Module({
  controllers: [MetricsController],
  providers: [ErrorTrackerService, MetricsService, MetricsMiddleware],
  exports: [ErrorTrackerService, MetricsService, MetricsMiddleware],
})
export class ObservabilityModule {}
