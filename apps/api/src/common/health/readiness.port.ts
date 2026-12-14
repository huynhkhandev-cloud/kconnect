export const READINESS_PROBE = Symbol('READINESS_PROBE');

export interface ReadinessProbeResult {
  mongodb: 'up' | 'down';
  redis: 'up' | 'down' | 'disabled';
}

export interface ReadinessProbe {
  check(): Promise<ReadinessProbeResult>;
}
