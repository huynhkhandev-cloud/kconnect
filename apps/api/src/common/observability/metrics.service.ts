import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

const LATENCY_BUCKETS_MS = [10, 50, 100, 250, 500, 1000, 2500, 5000] as const;

@Injectable()
export class MetricsService implements OnModuleInit, OnModuleDestroy {
  private readonly billingEvents = {
    webhook_unauthorized: 0,
    poll_recovered: 0,
    poll_failure: 0,
    stale_unmatched_scan: 0,
    paid_unapplied_scan: 0,
    payment_reconcile_failure: 0,
    daily_mismatch: 0,
    daily_report_failure: 0,
    lifecycle_failure: 0,
    quota_failure: 0,
    quota_drift: 0,
    purge_failure: 0,
  };
  private lastQuotaRollover = 0;
  private readonly httpCounts = new Map<string, number>();
  private readonly latencyBucketCounts = new Map<number, number>(
    LATENCY_BUCKETS_MS.map((b) => [b, 0]),
  );
  private latencyCount = 0;
  private latencySumMs = 0;
  private activeSockets = 0;
  private eventLoopHistogram: ReturnType<typeof monitorEventLoopDelay> | null = null;
  private readonly startedAtMs = Date.now();

  onModuleInit(): void {
    this.eventLoopHistogram = monitorEventLoopDelay({ resolution: 20 });
    this.eventLoopHistogram.enable();
  }

  onModuleDestroy(): void {
    if (this.eventLoopHistogram) {
      this.eventLoopHistogram.disable();
      this.eventLoopHistogram = null;
    }
  }

  recordHttpRequest(method: string, statusCode: number, durationMs: number): void {
    const statusClass = `${Math.floor(statusCode / 100)}xx`;
    const key = `${method.toUpperCase()}:${statusClass}`;
    this.httpCounts.set(key, (this.httpCounts.get(key) ?? 0) + 1);

    this.latencyCount++;
    this.latencySumMs += Math.max(0, durationMs);
    for (const bound of LATENCY_BUCKETS_MS) {
      if (durationMs <= bound) {
        this.latencyBucketCounts.set(bound, (this.latencyBucketCounts.get(bound) ?? 0) + 1);
      }
    }
  }

  getHttpServerErrorRate(): number {
    if (!this.latencyCount) return 0;
    let errors = 0;
    for (const [key, count] of this.httpCounts) {
      if (key.endsWith(':5xx')) errors += count;
    }
    return errors / this.latencyCount;
  }

  setActiveSocketCount(count: number): void {
    this.activeSockets = Math.max(0, count);
  }

  incrementActiveSockets(delta: number): void {
    this.activeSockets = Math.max(0, this.activeSockets + delta);
  }

  getEventLoopLagP95Ms(): number {
    if (!this.eventLoopHistogram) return 0;
    const ns = this.eventLoopHistogram.percentile(95);
    return Number.isFinite(ns) && ns > 0 ? Math.round((ns / 1_000_000) * 100) / 100 : 0;
  }

  recordBillingEvent(event: keyof MetricsService['billingEvents']): void {
    this.billingEvents[event]++;
  }

  recordQuotaRollover(): void {
    this.lastQuotaRollover = Math.floor(Date.now() / 1000);
  }

  renderPrometheus(includeBilling = false): string {
    const mem = process.memoryUsage();
    const uptimeSec = Math.floor((Date.now() - this.startedAtMs) / 1000);
    const lines: string[] = [
      '# HELP kconnect_process_uptime_seconds API process uptime in seconds',
      '# TYPE kconnect_process_uptime_seconds gauge',
      `kconnect_process_uptime_seconds ${uptimeSec}`,
      '# HELP kconnect_process_resident_memory_bytes Process RSS memory in bytes',
      '# TYPE kconnect_process_resident_memory_bytes gauge',
      `kconnect_process_resident_memory_bytes ${mem.rss}`,
      '# HELP kconnect_process_heap_used_bytes V8 heap used bytes',
      '# TYPE kconnect_process_heap_used_bytes gauge',
      `kconnect_process_heap_used_bytes ${mem.heapUsed}`,
      '# HELP kconnect_eventloop_lag_p95_ms Event loop p95 lag in milliseconds',
      '# TYPE kconnect_eventloop_lag_p95_ms gauge',
      `kconnect_eventloop_lag_p95_ms ${this.getEventLoopLagP95Ms()}`,
      '# HELP kconnect_socket_connections_active Active Socket.IO client connections',
      '# TYPE kconnect_socket_connections_active gauge',
      `kconnect_socket_connections_active ${this.activeSockets}`,
      '# HELP kconnect_http_requests_total Total HTTP requests by method and status class',
      '# TYPE kconnect_http_requests_total counter',
    ];

    if (includeBilling) {
      lines.push(
        '# HELP kconnect_quota_rollover_last_success_timestamp_seconds Last successful quota rollover on this worker, zero before first success',
        '# TYPE kconnect_quota_rollover_last_success_timestamp_seconds gauge',
        `kconnect_quota_rollover_last_success_timestamp_seconds ${this.lastQuotaRollover}`,
        '# HELP kconnect_billing_events_total Operational events by type, including reconciliation scans with outstanding work',
        '# TYPE kconnect_billing_events_total counter',
      );
      for (const [event, count] of Object.entries(this.billingEvents)) {
        lines.push(`kconnect_billing_events_total{event="${event}"} ${count}`);
      }
    }

    for (const [key, value] of this.httpCounts.entries()) {
      const [method, statusClass] = key.split(':');
      lines.push(
        `kconnect_http_requests_total{method="${method}",status_class="${statusClass}"} ${value}`,
      );
    }

    lines.push(
      '# HELP kconnect_http_request_duration_ms HTTP request latency histogram in ms',
      '# TYPE kconnect_http_request_duration_ms histogram',
    );
    for (const bound of LATENCY_BUCKETS_MS) {
      lines.push(
        `kconnect_http_request_duration_ms_bucket{le="${bound}"} ${this.latencyBucketCounts.get(bound) ?? 0}`,
      );
    }
    lines.push(`kconnect_http_request_duration_ms_bucket{le="+Inf"} ${this.latencyCount}`);
    lines.push(
      `kconnect_http_request_duration_ms_sum ${Math.round(this.latencySumMs * 100) / 100}`,
    );
    lines.push(`kconnect_http_request_duration_ms_count ${this.latencyCount}`);

    return `${lines.join('\n')}\n`;
  }
}
