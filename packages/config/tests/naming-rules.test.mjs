import assert from 'node:assert/strict';
import test from 'node:test';
import { ESLint } from 'eslint';
import { createDashboardNamingConfig, createStandardNamingConfig } from '../eslint.naming.mjs';

function createLinter(config) {
  return new ESLint({
    overrideConfigFile: true,
    overrideConfig: config,
  });
}

test('NFR-MNT-005 standard naming rejects usersService.ts and users.module.service.ts and allows users.service.ts', async () => {
  const eslint = createLinter(createStandardNamingConfig());

  const camelRes = await eslint.lintText('export const a = 1;\n', {
    filePath: 'src/modules/users/usersService.ts',
  });
  assert.ok(
    camelRes[0].messages.some((m) => m.ruleId === 'check-file/filename-naming-convention'),
    'expected usersService.ts to fail filename naming rule',
  );

  const doubleSuffixRes = await eslint.lintText('export const a = 1;\n', {
    filePath: 'src/modules/users/users.module.service.ts',
  });
  assert.ok(
    doubleSuffixRes[0].messages.some((m) => m.ruleId === 'check-file/filename-naming-convention'),
    'expected users.module.service.ts to fail filename naming rule',
  );

  const badFolderRes = await eslint.lintText('export const a = 1;\n', {
    filePath: 'src/modules/UsersModule/users.service.ts',
  });
  assert.ok(
    badFolderRes[0].messages.some((m) => m.ruleId === 'check-file/folder-naming-convention'),
    'expected UsersModule folder to fail folder naming rule',
  );

  const validPaths = [
    'src/modules/users/users.service.ts',
    'src/modules/tickets/application/assign-ticket.use-case.ts',
    'src/modules/tickets/application/assign-ticket.use-case.spec.ts',
    'src/modules/tickets/infrastructure/ticket.mongo-repository.ts',
    'src/index.ts',
    'src/main.ts',
    'test/tickets.e2e-spec.ts',
  ];

  for (const filePath of validPaths) {
    const res = await eslint.lintText('export const ok = true;\n', { filePath });
    assert.deepEqual(res[0].messages, [], `expected ${filePath} to pass naming rules`);
  }
});

test('NFR-MNT-005 dashboard naming allows Next.js routes, PascalCase components, and useXxx hooks', async () => {
  const eslint = createLinter(createDashboardNamingConfig());

  const validDashboardPaths = [
    'src/app/(app)/inbox/[ticketId]/page.tsx',
    'src/app/(auth)/login/page.tsx',
    'src/components/ui/Button.tsx',
    'src/features/tickets/components/TicketList.tsx',
    'src/features/tickets/hooks/useTickets.ts',
    'src/features/tickets/api/tickets.api.ts',
    'src/lib/http/api.client.ts',
  ];

  for (const filePath of validDashboardPaths) {
    const res = await eslint.lintText('export const ok = true;\n', { filePath });
    assert.deepEqual(res[0].messages, [], `expected ${filePath} to pass dashboard naming rules`);
  }

  const badComponent = await eslint.lintText('export const bad = true;\n', {
    filePath: 'src/components/ui/badButton.tsx',
  });
  assert.ok(
    badComponent[0].messages.some((m) => m.ruleId === 'check-file/filename-naming-convention'),
    'expected badButton.tsx to fail PascalCase component naming rule',
  );
});
