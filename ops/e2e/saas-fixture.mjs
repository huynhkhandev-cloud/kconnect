import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const api = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { MongoMemoryReplSet } = api('mongodb-memory-server');
const { NestFactory } = api('@nestjs/core');

export async function startSaasFixture() {
  const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const previous = { ...process.env };
  let app;
  async function close() {
    try {
      await app?.close();
    } finally {
      process.env = previous;
      await replica.stop();
    }
  }
  try {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DASHBOARD_URL: 'http://127.0.0.1:39448',
      API_PUBLIC_URL: 'http://127.0.0.1:39447',
      MONGODB_URI: replica.getUri(),
      MONGODB_DB_NAME: 'kconnect_saas_e2e',
      JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
      APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      FEATURE_MULTI_TENANT: 'true',
      ENABLE_SCHEDULED_JOBS: 'false',
      SEPAY_ENABLED: 'true',
      SEPAY_SIMULATE_URL: 'http://127.0.0.1:39447/api/v1/webhooks/sepay',
      SEPAY_ACCOUNT_NUMBER: '0123499999',
      SEPAY_BANK_CODE: 'Vietcombank',
      SEPAY_ACCOUNT_NAME: 'KCONNECT TEST',
      SEPAY_WEBHOOK_API_KEY: randomBytes(24).toString('hex'),
      SEPAY_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
      LOG_LEVEL: 'silent',
    });
    const { AppModule } = api('./dist/app.module.js');
    const { configureApplication } = api('./dist/bootstrap.util.js');
    const { EntitlementService } = api('./dist/modules/billing');
    app = await NestFactory.create(AppModule, {
      bodyParser: false,
      logger: false,
      abortOnError: false,
    });
    configureApplication(app);
    await app.listen(39447, '127.0.0.1');
    return {
      close,
      entitlements: app.get(EntitlementService),
      createStaff: () => createStaff(app),
    };
  } catch (error) {
    await close();
    throw error;
  }
}

async function createStaff(app) {
  const { USER_REPOSITORY } = api('./dist/modules/users');
  const { PasswordHasherService, generateTotpSecret, generateTotpCode } =
    api('./dist/modules/auth');
  const { encryptSecret } = api('./dist/common/security/encryption.util');
  const users = app.get(USER_REPOSITORY);
  const password = randomBytes(16).toString('hex') + 'Aa!2';
  const email = 'support-' + randomUUID() + '@example.org';
  const user = await users.create({
    fullName: 'Support Staff',
    email,
    passwordHash: await app.get(PasswordHasherService).hash(password),
    platformRole: 'support',
    status: 'active',
    role: 'agent',
  });
  const secret = generateTotpSecret();
  await users.updateTwoFactor(user.id, {
    isEnabled: true,
    secretEncrypted: encryptSecret(secret, process.env.APP_ENCRYPTION_KEY),
  });
  return { id: user.id, email, password, totp: () => generateTotpCode(secret) };
}
