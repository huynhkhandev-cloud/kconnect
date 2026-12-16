import { randomUUID } from 'node:crypto';
import { userInfo } from 'node:os';
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { platformRoleSchema } from '@kconnect/shared';
import { z } from 'zod';
import { AppModule } from '../src/app.module';
import { PlatformService } from '../src/modules/platform-admin';
import { USER_REPOSITORY, type UserRepository } from '../src/modules/users';

async function main() {
  const { values } = parseArgs({
    options: { email: { type: 'string' }, role: { type: 'string' }, reason: { type: 'string' } },
  });
  const email = z.email().parse(values.email);
  const role = platformRoleSchema.parse(values.role);
  const reason = z
    .string()
    .trim()
    .min(10)
    .max(500)
    .parse(values.reason ?? 'Platform role provisioned by admin:grant');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    const target = await app.get<UserRepository>(USER_REPOSITORY).findByEmail(email);
    if (!target) throw new Error('Account not found');
    await app.get(PlatformService).changeRole(
      {
        id: 'cli:' + userInfo().username,
        role: 'system',
        requestId: randomUUID(),
        userAgent: 'admin:grant',
        ip: null,
      },
      target.id,
      role,
      reason,
    );
    process.stdout.write('Granted ' + role + ' to ' + target.id + '\n');
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : 'Role grant failed') + '\n');
  process.exitCode = 1;
});
