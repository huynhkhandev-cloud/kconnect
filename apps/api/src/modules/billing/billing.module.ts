import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ENTITLEMENT_SERVICE } from '../../common/billing/entitlement.port';
import { SEAT_LIMIT_CHECKER } from '../workspaces';
import { BillingCatalogService } from './application/billing-catalog.service';
import { EntitlementService } from './application/entitlement.service';
import { PeriodRolloverJob } from './application/period-rollover.job';
import { QuotaNotificationListener } from './application/quota-notification.listener';
import {
  BILLING_CATALOG_REPOSITORY,
  GAUGE_COUNTER_PORT,
  USAGE_BUCKET_REPOSITORY,
} from './domain/billing.repository';
import { BillingCatalogMongoRepository } from './infrastructure/repositories/billing-catalog.mongo-repository';
import { GaugeCounterMongoAdapter } from './infrastructure/repositories/gauge-counter.adapter';
import { UsageBucketMongoRepository } from './infrastructure/repositories/usage-bucket.mongo-repository';
import { AddOnPackSchema, AddOnPackSchemaModel } from './infrastructure/schemas/add-on-pack.schema';
import { FeatureSchema, FeatureSchemaModel } from './infrastructure/schemas/feature.schema';
import { InvoiceSchema, InvoiceSchemaModel } from './infrastructure/schemas/invoice.schema';
import {
  PaymentTransactionSchema,
  PaymentTransactionSchemaModel,
} from './infrastructure/schemas/payment-transaction.schema';
import { PaymentSchema, PaymentSchemaModel } from './infrastructure/schemas/payment.schema';
import { PlanPriceSchema, PlanPriceSchemaModel } from './infrastructure/schemas/plan-price.schema';
import { PlanSchema, PlanSchemaModel } from './infrastructure/schemas/plan.schema';
import {
  SubscriptionEventSchema,
  SubscriptionEventSchemaModel,
} from './infrastructure/schemas/subscription-event.schema';
import {
  SubscriptionSchema,
  SubscriptionSchemaModel,
} from './infrastructure/schemas/subscription.schema';
import {
  UsageBucketSchema,
  UsageBucketSchemaModel,
} from './infrastructure/schemas/usage-bucket.schema';
import {
  UsageEventSchema,
  UsageEventSchemaModel,
} from './infrastructure/schemas/usage-event.schema';
import { BillingPlansController } from './presentation/billing-plans.controller';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: FeatureSchemaModel.name, schema: FeatureSchema },
      { name: PlanSchemaModel.name, schema: PlanSchema },
      { name: PlanPriceSchemaModel.name, schema: PlanPriceSchema },
      { name: AddOnPackSchemaModel.name, schema: AddOnPackSchema },
      { name: SubscriptionSchemaModel.name, schema: SubscriptionSchema },
      { name: SubscriptionEventSchemaModel.name, schema: SubscriptionEventSchema },
      { name: UsageBucketSchemaModel.name, schema: UsageBucketSchema },
      { name: UsageEventSchemaModel.name, schema: UsageEventSchema },
      { name: InvoiceSchemaModel.name, schema: InvoiceSchema },
      { name: PaymentSchemaModel.name, schema: PaymentSchema },
      { name: PaymentTransactionSchemaModel.name, schema: PaymentTransactionSchema },
    ]),
  ],
  controllers: [BillingPlansController],
  providers: [
    {
      provide: BILLING_CATALOG_REPOSITORY,
      useClass: BillingCatalogMongoRepository,
    },
    {
      provide: USAGE_BUCKET_REPOSITORY,
      useClass: UsageBucketMongoRepository,
    },
    {
      provide: GAUGE_COUNTER_PORT,
      useClass: GaugeCounterMongoAdapter,
    },
    EntitlementService,
    {
      provide: ENTITLEMENT_SERVICE,
      useExisting: EntitlementService,
    },
    {
      provide: SEAT_LIMIT_CHECKER,
      useExisting: EntitlementService,
    },
    BillingCatalogService,
    QuotaNotificationListener,
    PeriodRolloverJob,
  ],
  exports: [
    BILLING_CATALOG_REPOSITORY,
    USAGE_BUCKET_REPOSITORY,
    GAUGE_COUNTER_PORT,
    EntitlementService,
    ENTITLEMENT_SERVICE,
    SEAT_LIMIT_CHECKER,
    BillingCatalogService,
    QuotaNotificationListener,
    PeriodRolloverJob,
    MongooseModule,
  ],
})
export class BillingModule {}
