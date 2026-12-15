import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { createApiBoundariesConfig } from '../eslint.boundaries.mjs';

function writeFixtureFile(root, relPath, content) {
  const fullPath = join(root, relPath);
  mkdirSync(join(fullPath, '..'), { recursive: true });
  writeFileSync(fullPath, content, 'utf8');
  return fullPath;
}

function createFixtureProject() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kconnect-boundaries-')));

  writeFixtureFile(
    dir,
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        target: 'ES2023',
        module: 'CommonJS',
        moduleResolution: 'Node',
        strict: true,
      },
      include: ['src/**/*.ts'],
    }),
  );

  // Valid base files
  writeFixtureFile(dir, 'src/modules/users/domain/user.entity.ts', 'export class UserEntity {}\n');
  writeFixtureFile(
    dir,
    'src/modules/users/application/get-user.query.ts',
    "import { UserEntity } from '../domain/user.entity';\nexport const getUser = () => new UserEntity();\n",
  );
  writeFixtureFile(
    dir,
    'src/modules/users/index.ts',
    "export { getUser } from './application/get-user.query';\n",
  );
  writeFixtureFile(
    dir,
    'src/modules/tickets/domain/ticket.entity.ts',
    'export class TicketEntity {}\n',
  );
  writeFixtureFile(
    dir,
    'src/modules/tickets/infrastructure/ticket.mongo-repository.ts',
    "import { TicketEntity } from '../domain/ticket.entity';\nexport class TicketMongoRepository { create() { return new TicketEntity(); } }\n",
  );
  writeFixtureFile(
    dir,
    'src/modules/tickets/application/create-ticket.use-case.ts',
    "import { TicketEntity } from '../domain/ticket.entity';\nimport { getUser } from '../../users';\nexport const createTicket = () => ({ user: getUser(), ticket: new TicketEntity() });\n",
  );
  writeFixtureFile(
    dir,
    'src/modules/tickets/presentation/tickets.controller.ts',
    "import { createTicket } from '../application/create-ticket.use-case';\nexport const handle = () => createTicket();\n",
  );

  // Failing fixtures (one per boundary rule)
  writeFixtureFile(
    dir,
    'src/modules/tickets/domain/bad-nestjs.entity.ts',
    "import { Injectable } from '@nestjs/common';\nexport const bad = Injectable;\n",
  );
  writeFixtureFile(
    dir,
    'src/modules/tickets/domain/bad-mongoose.entity.ts',
    "import mongoose from 'mongoose';\nexport const bad = mongoose;\n",
  );
  writeFixtureFile(
    dir,
    'src/modules/tickets/application/bad-infra.use-case.ts',
    "import { TicketMongoRepository } from '../infrastructure/ticket.mongo-repository';\nexport const bad = TicketMongoRepository;\n",
  );
  writeFixtureFile(
    dir,
    'src/modules/tickets/presentation/bad-infra.controller.ts',
    "import { TicketMongoRepository } from '../infrastructure/ticket.mongo-repository';\nexport const bad = TicketMongoRepository;\n",
  );
  writeFixtureFile(
    dir,
    'src/modules/tickets/application/bad-deep-import.use-case.ts',
    "import { UserEntity } from '../../users/domain/user.entity';\nexport const bad = UserEntity;\n",
  );
  writeFixtureFile(
    dir,
    'src/common/utils/cycle-a.util.ts',
    "import { b } from './cycle-b.util';\nexport const a = () => b;\n",
  );
  writeFixtureFile(
    dir,
    'src/common/utils/cycle-b.util.ts',
    "import { a } from './cycle-a.util';\nexport const b = () => a;\n",
  );

  return dir;
}

test('NFR-MNT-002 layer, cross-module entry-point, and cycle boundaries are enforced', async () => {
  const dir = createFixtureProject();
  try {
    const eslint = new ESLint({
      cwd: dir,
      overrideConfigFile: true,
      overrideConfig: [
        ...tseslint.configs.recommended,
        ...createApiBoundariesConfig({ rootDir: dir, tsconfigPath: join(dir, 'tsconfig.json') }),
      ],
    });

    const validFiles = [
      'src/modules/users/domain/user.entity.ts',
      'src/modules/users/application/get-user.query.ts',
      'src/modules/users/index.ts',
      'src/modules/tickets/domain/ticket.entity.ts',
      'src/modules/tickets/infrastructure/ticket.mongo-repository.ts',
      'src/modules/tickets/application/create-ticket.use-case.ts',
      'src/modules/tickets/presentation/tickets.controller.ts',
    ];

    for (const rel of validFiles) {
      const results = await eslint.lintFiles([join(dir, rel)]);
      assert.deepEqual(
        results[0].messages,
        [],
        `expected valid file ${rel} to pass, got: ${JSON.stringify(results[0].messages)}`,
      );
    }

    const boundaryViolations = [
      'src/modules/tickets/domain/bad-nestjs.entity.ts',
      'src/modules/tickets/domain/bad-mongoose.entity.ts',
      'src/modules/tickets/application/bad-infra.use-case.ts',
      'src/modules/tickets/presentation/bad-infra.controller.ts',
      'src/modules/tickets/application/bad-deep-import.use-case.ts',
    ];

    for (const rel of boundaryViolations) {
      const results = await eslint.lintFiles([join(dir, rel)]);
      assert.ok(
        results[0].messages.some((m) => m.ruleId === 'boundaries/dependencies'),
        `expected ${rel} to fail boundaries/dependencies, got: ${JSON.stringify(results[0].messages)}`,
      );
    }

    const cycleResults = await eslint.lintFiles([join(dir, 'src/common/utils/cycle-a.util.ts')]);
    assert.ok(
      cycleResults[0].messages.some((m) => m.ruleId === 'import-x/no-cycle'),
      `expected cycle-a.util.ts to fail import-x/no-cycle, got: ${JSON.stringify(cycleResults[0].messages)}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S6.1 / T6.1.4 tenancy lint rules reject raw collection(), plan_code checks, Mongoose in presentation, and PlatformScope in tenant modules', async () => {
  const dir = createFixtureProject();
  try {
    writeFixtureFile(
      dir,
      'src/common/tenancy/platform-scope.util.ts',
      'export const PlatformScope = { run: async (_r: string, fn: () => unknown) => fn() };\n',
    );
    writeFixtureFile(
      dir,
      'src/modules/tickets/infrastructure/bad-raw-collection.mongo-repository.ts',
      'export const bad = (conn: { collection: (n: string) => unknown }) => conn.collection("tickets");\n',
    );
    writeFixtureFile(
      dir,
      'src/modules/tickets/application/bad-plan-check.use-case.ts',
      'export const isStarter = (sub: { plan_code: string }) => sub.plan_code === "starter";\n',
    );
    writeFixtureFile(
      dir,
      'src/modules/tickets/presentation/bad-mongoose.controller.ts',
      "import type { Model } from 'mongoose';\nexport type BadModel = Model<unknown>;\n",
    );
    writeFixtureFile(
      dir,
      'src/modules/tickets/application/bad-platform-scope.use-case.ts',
      "import { PlatformScope } from '../../../common/tenancy/platform-scope.util';\nexport const leak = () => PlatformScope.run('bypass', () => 1);\n",
    );
    writeFixtureFile(
      dir,
      'src/modules/platform-admin/application/allowed-platform-scope.use-case.ts',
      "import { PlatformScope } from '../../../common/tenancy/platform-scope.util';\nexport const ok = () => PlatformScope.run('admin audit', () => 1);\n",
    );

    const eslint = new ESLint({
      cwd: dir,
      overrideConfigFile: true,
      overrideConfig: [
        ...tseslint.configs.recommended,
        ...createApiBoundariesConfig({ rootDir: dir, tsconfigPath: join(dir, 'tsconfig.json') }),
      ],
    });

    const rawColRes = await eslint.lintFiles([
      join(dir, 'src/modules/tickets/infrastructure/bad-raw-collection.mongo-repository.ts'),
    ]);
    assert.ok(
      rawColRes[0].messages.some((m) => m.ruleId === 'no-restricted-syntax'),
      `expected raw collection() to fail, got: ${JSON.stringify(rawColRes[0].messages)}`,
    );

    const planCheckRes = await eslint.lintFiles([
      join(dir, 'src/modules/tickets/application/bad-plan-check.use-case.ts'),
    ]);
    assert.ok(
      planCheckRes[0].messages.some((m) => m.ruleId === 'no-restricted-syntax'),
      `expected plan_code check to fail, got: ${JSON.stringify(planCheckRes[0].messages)}`,
    );

    const presMongooseRes = await eslint.lintFiles([
      join(dir, 'src/modules/tickets/presentation/bad-mongoose.controller.ts'),
    ]);
    assert.ok(
      presMongooseRes[0].messages.some((m) => m.ruleId === 'boundaries/dependencies'),
      `expected Mongoose in presentation to fail, got: ${JSON.stringify(presMongooseRes[0].messages)}`,
    );

    const tenantScopeRes = await eslint.lintFiles([
      join(dir, 'src/modules/tickets/application/bad-platform-scope.use-case.ts'),
    ]);
    assert.ok(
      tenantScopeRes[0].messages.some((m) => m.ruleId === 'no-restricted-imports'),
      `expected PlatformScope in tickets module to fail, got: ${JSON.stringify(tenantScopeRes[0].messages)}`,
    );

    const adminScopeRes = await eslint.lintFiles([
      join(dir, 'src/modules/platform-admin/application/allowed-platform-scope.use-case.ts'),
    ]);
    assert.deepEqual(
      adminScopeRes[0].messages,
      [],
      `expected PlatformScope in platform-admin to pass, got: ${JSON.stringify(adminScopeRes[0].messages)}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
