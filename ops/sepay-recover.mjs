import { createRequire } from 'node:module';

const api = createRequire(new URL('../apps/api/package.json', import.meta.url));

class UsageError extends Error {}

async function recover() {
  if (process.argv.length !== 3 || process.argv[2] !== '--apply') {
    throw new UsageError('Usage: node ops/sepay-recover.mjs --apply');
  }

  for (const name of [
    'MONGODB_URI',
    'MONGODB_DB_NAME',
    'SEPAY_API_TOKEN',
    'SEPAY_ACCOUNT_NUMBER',
  ]) {
    if (!process.env[name]?.trim()) throw new UsageError('Missing ' + name);
  }
  if (!/^(true|1)$/i.test(process.env.SEPAY_ENABLED?.trim() ?? '')) {
    throw new UsageError('Set SEPAY_ENABLED=true to run recovery');
  }
  if (!process.env.SEPAY_ACCOUNT_NUMBER.split(',').every((account) => account.trim())) {
    throw new UsageError('Check SEPAY_ACCOUNT_NUMBER');
  }

  process.env.ENABLE_SCHEDULED_JOBS = 'false';
  process.env.LOG_LEVEL = 'silent';
  const { NestFactory } = api('@nestjs/core');
  const { AppModule } = api('./dist/app.module');
  const { SepayPaymentService } = api('./dist/modules/billing');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    const payments = app.get(SepayPaymentService);
    const poll = await payments.pollSepayTransactions();
    const reconciliation = await payments.reconcilePendingPaidInvoices();
    console.log(JSON.stringify({ poll, reconciliation }));
    if (poll.skipped || reconciliation.skipped) process.exitCode = 2;
  } finally {
    await app.close();
  }
}

recover().catch((error) => {
  // Only surface local validation messages. Driver errors can include connection details.
  const message =
    error instanceof UsageError
      ? error.message
      : 'Recovery failed. Check API build, database connectivity and SePay availability before retrying.';
  console.error(message);
  process.exitCode = 1;
});
