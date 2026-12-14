import { Inject, Injectable } from '@nestjs/common';
import type { EnvConfig } from './env.config';

export const ENV_CONFIG = Symbol('ENV_CONFIG');

/**
 * Strongly typed configuration service so no code reads process.env directly.
 */
@Injectable()
export class AppConfigService {
  constructor(@Inject(ENV_CONFIG) private readonly env: EnvConfig) {}

  get<K extends keyof EnvConfig>(key: K): EnvConfig[K] {
    return this.env[key];
  }

  get isProduction(): boolean {
    return this.env.NODE_ENV === 'production';
  }

  get isDevelopment(): boolean {
    return this.env.NODE_ENV === 'development';
  }

  get isTest(): boolean {
    return this.env.NODE_ENV === 'test';
  }
}
