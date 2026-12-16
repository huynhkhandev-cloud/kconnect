import { Inject, Injectable } from '@nestjs/common';
import { platformLocationsSchema, platformSummarySchema } from '@kconnect/shared';
import { AppConfigService } from '../../../common/config/app-config.service';
import { MetricsService } from '../../../common/observability/metrics.service';
import { PlatformScope } from '../../../common/tenancy/platform-scope.util';
import type { AdminActor } from '../domain/platform.repository';
import {
  PLATFORM_INSIGHTS,
  type PlatformInsightsRepository,
  type PlatformSnapshot,
} from '../domain/platform-insights.repository';

@Injectable()
export class PlatformInsightsService {
  private cached?: { until: number; value: Promise<PlatformSnapshot & { api_error_rate: number }> };

  constructor(
    @Inject(PLATFORM_INSIGHTS) private readonly repository: PlatformInsightsRepository,
    private readonly metrics: MetricsService,
    private readonly config: AppConfigService,
  ) {}

  summary(actor: AdminActor) {
    return PlatformScope.run(
      { actorUserId: actor.id, actorRole: actor.role, reason: 'View platform summary' },
      async () => {
        const now = Date.now();
        if (!this.cached || now >= this.cached.until) {
          const value = this.repository.snapshot(new Date(now)).then((snapshot) => ({
            ...snapshot,
            api_error_rate: this.metrics.getHttpServerErrorRate(),
          }));
          this.cached = { until: now + 300000, value };
          void value.catch(() => {
            if (this.cached?.value === value) this.cached = undefined;
          });
        }
        return platformSummarySchema.parse({
          ...(await this.cached.value),
          platform_role: actor.role,
          environment: this.config.get('SENTRY_ENVIRONMENT') ?? this.config.get('NODE_ENV'),
        });
      },
    );
  }

  locate(actor: AdminActor, query: string) {
    return PlatformScope.run(
      {
        actorUserId: actor.id,
        actorRole: actor.role,
        reason: 'Resolve platform resource locations',
      },
      async () =>
        platformLocationsSchema.parse(
          await this.repository.locate(query, actor.role === 'finance'),
        ),
    );
  }
}
