import { z } from 'zod';

const MIN_SECRET_LENGTH = 32;
const AES_256_KEY_BYTES = 32;

const DISALLOWED_PROD_SECRET_PATTERNS = [
  /changeme/i,
  /placeholder/i,
  /example/i,
  /^dev[-_]/i,
  /^test[-_]/i,
  /^(.)\1+$/,
];

const booleanFromEnvSchema = z.preprocess((value) => {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') {
      return true;
    }
    if (normalized === 'false' || normalized === '0') {
      return false;
    }
  }
  return value;
}, z.boolean());

const optionalNonEmptyString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().min(1).optional(),
);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
    DASHBOARD_URL: z.string().url().default('http://localhost:3000'),
    MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
    MONGODB_DB_NAME: z.string().min(1).default('kconnect_dev'),
    REDIS_URL: optionalNonEmptyString,
    REDIS_KEY_PREFIX: z.string().default('kconnect:dev:'),
    JWT_ACCESS_SECRET: z
      .string()
      .min(MIN_SECRET_LENGTH, `JWT_ACCESS_SECRET must be at least ${MIN_SECRET_LENGTH} characters`),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    APP_ENCRYPTION_KEY: z.string().min(1, 'APP_ENCRYPTION_KEY is required'),
    CLOUDFLARE_ACCOUNT_ID: optionalNonEmptyString,
    CLOUDFLARE_EMAIL_API_TOKEN: optionalNonEmptyString,
    MAIL_FROM: optionalNonEmptyString,
    STORAGE_DRIVER: z.enum(['local_disk', 's3']).default('local_disk'),
    UPLOAD_DIR: z.string().min(1).default('./var/uploads'),
    S3_ENDPOINT: optionalNonEmptyString,
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET: optionalNonEmptyString,
    S3_ACCESS_KEY_ID: optionalNonEmptyString,
    S3_SECRET_ACCESS_KEY: optionalNonEmptyString,
    S3_KEY_PREFIX: z.string().default('uploads/'),
    S3_FORCE_PATH_STYLE: booleanFromEnvSchema.default(true),
    JOB_SCHEDULER_DRIVER: z.enum(['in_process', 'bullmq']).default('in_process'),
    MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).default(10_485_760),
    RATE_LIMIT_GENERAL_PER_MIN: z.coerce.number().int().min(1).default(600),
    RATE_LIMIT_LOGIN_PER_MIN: z.coerce.number().int().min(1).default(10),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    SENTRY_DSN: optionalNonEmptyString,
    SENTRY_ENVIRONMENT: optionalNonEmptyString,
    SENTRY_RELEASE: optionalNonEmptyString,
    METRICS_BEARER_TOKEN: optionalNonEmptyString,
    FEATURE_EMAIL_CHANNEL: booleanFromEnvSchema.default(false),
    FEATURE_SOCIAL_CHANNELS: booleanFromEnvSchema.default(false),
    FEATURE_AI_CLASSIFIER: booleanFromEnvSchema.default(false),
    FEATURE_MULTI_TENANT: booleanFromEnvSchema.default(false),
    DEFAULT_WORKSPACE_SLUG: z.string().min(3).max(40).default('default'),
    FEATURE_SIGNUP: booleanFromEnvSchema.default(true),
    SIGNUP_MODE: z.enum(['open', 'invite_only', 'closed']).default('open'),
    MAX_FREE_WORKSPACES_PER_USER: z.coerce.number().int().min(1).max(20).default(3),
    SEPAY_ENABLED: booleanFromEnvSchema.default(true),
    SEPAY_BANK_CODE: z.string().min(1).default('Vietcombank'),
    SEPAY_ACCOUNT_NUMBER: z.string().min(1).default('0123499999'),
    SEPAY_ACCOUNT_NAME: z.string().min(1).default('KCONNECT JSC'),
    SEPAY_WEBHOOK_API_KEY: optionalNonEmptyString,
    SEPAY_PREVIOUS_WEBHOOK_API_KEY: optionalNonEmptyString,
    SEPAY_PREVIOUS_KEY_EXPIRES_AT: optionalNonEmptyString.pipe(
      z.iso.datetime({ offset: true }).optional(),
    ),
    SEPAY_WEBHOOK_SECRET: optionalNonEmptyString,
    SEPAY_API_TOKEN: optionalNonEmptyString,
    SEPAY_QR_BASE_URL: z.string().url().default('https://qr.sepay.vn/img'),
    SEPAY_API_BASE_URL: z.string().url().default('https://my.sepay.vn/userapi'),
    PAYMENT_CODE_PREFIX: z.string().min(2).max(6).default('KC'),
    INVOICE_EXPIRY_HOURS: z.coerce.number().int().min(1).max(720).default(72),
    SEPAY_IP_ALLOWLIST: optionalNonEmptyString,
    PLATFORM_ADMIN_IP_ALLOWLIST: optionalNonEmptyString,
    BILLING_GRACE_DAYS: z.coerce.number().int().min(1).max(60).default(7),
    BILLING_RENEWAL_LEAD_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    LLM_BASE_URL: optionalNonEmptyString,
    LLM_API_KEY: optionalNonEmptyString,
    LLM_MODEL: z.string().min(1).default('gpt-4o-mini'),
    LLM_MAX_CALLS_PER_MIN: z.coerce.number().int().min(1).max(1000).default(30),
    LLM_MAX_CALLS_PER_DAY: z.coerce.number().int().min(1).max(100_000).default(5000),
    CONTEXT_HUB_BASE_URL: z.string().url().default('https://context-hub.letridev.cloud'),
    CONTEXT_HUB_ALLOWED_HOSTS: z.string().default('context-hub.letridev.cloud'),
    CONTEXT_HUB_QUERY_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(5_000),
    CONTEXT_HUB_INGEST_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(30_000),
    CONTEXT_HUB_PROVISIONING_TOKEN: optionalNonEmptyString,
    FEATURE_PERSONAL_CHANNELS: booleanFromEnvSchema.default(false),
    PERSONAL_CHANNELS_KILL_SWITCH: booleanFromEnvSchema.default(false),
    ENABLE_SCHEDULED_JOBS: booleanFromEnvSchema.default(true),
    TRUST_PROXY: booleanFromEnvSchema.default(false),
  })
  .superRefine((env, ctx) => {
    if (
      Boolean(env.SEPAY_PREVIOUS_WEBHOOK_API_KEY) !== Boolean(env.SEPAY_PREVIOUS_KEY_EXPIRES_AT)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['SEPAY_PREVIOUS_KEY_EXPIRES_AT'],
        message: 'Configure both the previous webhook key and its expiry during rotation',
      });
    }
    const decodedKey = Buffer.from(env.APP_ENCRYPTION_KEY, 'base64');
    if (decodedKey.byteLength !== AES_256_KEY_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['APP_ENCRYPTION_KEY'],
        message: `APP_ENCRYPTION_KEY must be a base64-encoded ${AES_256_KEY_BYTES}-byte key`,
      });
    }

    if (env.REDIS_URL && env.REDIS_KEY_PREFIX.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REDIS_KEY_PREFIX'],
        message: 'REDIS_KEY_PREFIX is required when REDIS_URL is configured',
      });
    }

    if (env.NODE_ENV === 'production') {
      if (DISALLOWED_PROD_SECRET_PATTERNS.some((re) => re.test(env.JWT_ACCESS_SECRET))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_ACCESS_SECRET'],
          message: 'JWT_ACCESS_SECRET cannot use a default or placeholder value in production',
        });
      }

      if (DISALLOWED_PROD_SECRET_PATTERNS.some((re) => re.test(env.APP_ENCRYPTION_KEY))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['APP_ENCRYPTION_KEY'],
          message: 'APP_ENCRYPTION_KEY cannot use a default or placeholder value in production',
        });
      }

      const usesTls =
        env.MONGODB_URI.startsWith('mongodb+srv://') ||
        /[?&](?:tls|ssl)=true(?:&|$)/i.test(env.MONGODB_URI);
      if (!usesTls) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['MONGODB_URI'],
          message: 'MONGODB_URI must enable TLS in production',
        });
      }
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(rawEnv: Record<string, unknown>): EnvConfig {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : 'ENV';
      return `  - ${path}: ${issue.message}`;
    });
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
