import { randomBytes } from 'node:crypto';
import { validateEnv } from './env.config';

function buildValidEnv(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    NODE_ENV: 'development',
    PORT: '4000',
    API_PUBLIC_URL: 'http://localhost:4000',
    DASHBOARD_URL: 'http://localhost:3000',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/kconnect_dev',
    MONGODB_DB_NAME: 'kconnect_dev',
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
    APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    ...overrides,
  };
}

describe('NFR-OBS-001 / T0.4.1 env configuration validation', () => {
  it('parses valid environment variables with defaults', () => {
    const config = validateEnv(buildValidEnv());
    expect(config.PORT).toBe(4000);
    expect(config.JWT_ACCESS_TTL_SECONDS).toBe(900);
    expect(config.REFRESH_TOKEN_TTL_DAYS).toBe(7);
    expect(config.MAX_UPLOAD_BYTES).toBe(10_485_760);
    expect(config.FEATURE_EMAIL_CHANNEL).toBe(false);
    expect(config.ENABLE_SCHEDULED_JOBS).toBe(true);
    expect(config.STORAGE_DRIVER).toBe('local_disk');
  });

  it('coerces string booleans accurately', () => {
    const config = validateEnv(
      buildValidEnv({
        FEATURE_EMAIL_CHANNEL: 'true',
        ENABLE_SCHEDULED_JOBS: 'false',
        TRUST_PROXY: '1',
      }),
    );
    expect(config.FEATURE_EMAIL_CHANNEL).toBe(true);
    expect(config.ENABLE_SCHEDULED_JOBS).toBe(false);
    expect(config.TRUST_PROXY).toBe(true);
  });

  it('fails fast naming MONGODB_URI when missing', () => {
    const env = buildValidEnv();
    delete env.MONGODB_URI;
    expect(() => validateEnv(env)).toThrow(/MONGODB_URI/);
  });

  it('rejects short JWT_ACCESS_SECRET and invalid APP_ENCRYPTION_KEY length', () => {
    expect(() => validateEnv(buildValidEnv({ JWT_ACCESS_SECRET: 'too-short' }))).toThrow(
      /JWT_ACCESS_SECRET/,
    );
    expect(() =>
      validateEnv(buildValidEnv({ APP_ENCRYPTION_KEY: Buffer.from('short').toString('base64') })),
    ).toThrow(/APP_ENCRYPTION_KEY/);
  });

  it('requires REDIS_KEY_PREFIX when REDIS_URL is set', () => {
    expect(() =>
      validateEnv(
        buildValidEnv({
          REDIS_URL: 'rediss://redis.example.com:6379',
          REDIS_KEY_PREFIX: '   ',
        }),
      ),
    ).toThrow(/REDIS_KEY_PREFIX/);
  });

  it('rejects placeholder secrets and non-TLS MongoDB URIs in production', () => {
    expect(() =>
      validateEnv(
        buildValidEnv({
          NODE_ENV: 'production',
          MONGODB_URI: 'mongodb+srv://cluster.example.net',
          JWT_ACCESS_SECRET: 'changeme_placeholder_secret_1234567890',
        }),
      ),
    ).toThrow(/JWT_ACCESS_SECRET/);

    expect(() =>
      validateEnv(
        buildValidEnv({
          NODE_ENV: 'production',
          MONGODB_URI: 'mongodb://127.0.0.1:27017/kconnect_prod',
        }),
      ),
    ).toThrow(/MONGODB_URI/);

    const prodValid = validateEnv(
      buildValidEnv({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb+srv://cluster.example.net/kconnect_prod',
      }),
    );
    expect(prodValid.NODE_ENV).toBe('production');
  });
});
