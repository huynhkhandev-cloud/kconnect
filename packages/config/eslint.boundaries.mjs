import { realpathSync } from 'node:fs';
import boundaries from 'eslint-plugin-boundaries';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import importX from 'eslint-plugin-import-x';

/**
 * Clean/Hexagonal layer & module boundary enforcement for apps/api.
 *
 * Enforces docs/03-architecture.md §4.1 and docs/04-conventions.md §3:
 * - domain: pure TypeScript (no NestJS, Mongoose, Express, Socket.IO; no other layers)
 * - application: may depend on domain & common; never infrastructure, presentation, Mongoose, Express, Socket.IO
 * - presentation: may depend on application, domain, common; never infrastructure
 * - infrastructure: may implement domain ports and use common/shared infrastructure
 * - cross-module imports: only through a module's public index.ts entry point
 * - no circular imports (import-x/no-cycle)
 */
export function createApiBoundariesConfig(options = {}) {
  const { rootDir, tsconfigPath } = options;
  const resolvedRootDir = rootDir ? realpathSync(rootDir) : undefined;

  return [
    {
      files: ['src/**/*.ts'],
      plugins: {
        boundaries,
        'import-x': importX,
      },
      settings: {
        ...importX.flatConfigs.typescript.settings,
        ...(resolvedRootDir ? { 'boundaries/root-path': resolvedRootDir } : {}),
        'import-x/resolver-next': [
          createTypeScriptImportResolver({
            alwaysTryTypes: true,
            ...(tsconfigPath ? { project: tsconfigPath } : {}),
          }),
        ],
        'import/resolver': {
          typescript: {
            alwaysTryTypes: true,
            ...(tsconfigPath ? { project: tsconfigPath } : {}),
          },
          node: true,
        },
        'boundaries/include': ['src/**/*.ts'],
        'boundaries/elements': [
          {
            type: 'module-domain',
            pattern: 'src/modules/*/domain',
            capture: ['moduleName'],
          },
          {
            type: 'module-application',
            pattern: 'src/modules/*/application',
            capture: ['moduleName'],
          },
          {
            type: 'module-infrastructure',
            pattern: 'src/modules/*/infrastructure',
            capture: ['moduleName'],
          },
          {
            type: 'module-presentation',
            pattern: 'src/modules/*/presentation',
            capture: ['moduleName'],
          },
          {
            type: 'module-root',
            pattern: 'src/modules/*',
            capture: ['moduleName'],
          },
          {
            type: 'common',
            pattern: 'src/common',
          },
          {
            type: 'shared-infra',
            pattern: 'src/infrastructure',
          },
        ],
        'boundaries/files': [
          {
            pattern: 'src/modules/*/index.ts',
            category: 'module-entry',
          },
        ],
      },
      rules: {
        'import-x/no-cycle': ['error', { maxDepth: 10, ignoreExternal: true }],
        'boundaries/dependencies': [
          'error',
          {
            default: 'allow',
            checkAllOrigins: true,
            policies: [
              // 1. Domain layer: zero framework imports & no outer layers
              {
                from: { element: { types: 'module-domain' } },
                disallow: [
                  {
                    to: {
                      module: {
                        origin: 'external',
                        source: ['@nestjs/*', 'mongoose', 'express', 'socket.io', 'ioredis'],
                      },
                    },
                  },
                  {
                    to: {
                      element: {
                        types: [
                          'module-application',
                          'module-infrastructure',
                          'module-presentation',
                          'shared-infra',
                        ],
                      },
                    },
                  },
                ],
                message:
                  'Domain layer must remain pure TypeScript with no framework or outer-layer imports.',
              },
              // 2. Application layer: no infrastructure/presentation and no Mongoose/Express/Socket.IO
              {
                from: { element: { types: 'module-application' } },
                disallow: [
                  {
                    to: {
                      module: {
                        origin: 'external',
                        source: ['mongoose', '@nestjs/mongoose', 'express', 'socket.io'],
                      },
                    },
                  },
                  {
                    to: {
                      element: {
                        types: ['module-infrastructure', 'module-presentation', 'shared-infra'],
                      },
                    },
                  },
                ],
                message:
                  'Application layer must depend only on domain and ports, never infrastructure or presentation.',
              },
              // 3. Presentation layer: presentation -> application -> domain (never infrastructure or Mongoose)
              {
                from: { element: { types: 'module-presentation' } },
                disallow: [
                  {
                    to: {
                      module: {
                        origin: 'external',
                        source: ['mongoose', '@nestjs/mongoose'],
                      },
                    },
                  },
                  {
                    to: {
                      element: {
                        types: ['module-infrastructure', 'shared-infra'],
                      },
                    },
                  },
                ],
                message:
                  'Presentation layer must call application use cases, not infrastructure or Mongoose models directly.',
              },
              // 4. Cross-module imports: disallow importing any internal layer of another module
              {
                from: {
                  element: {
                    types: [
                      'module-domain',
                      'module-application',
                      'module-infrastructure',
                      'module-presentation',
                      'module-root',
                    ],
                  },
                },
                disallow: [
                  {
                    to: {
                      element: {
                        types: [
                          'module-domain',
                          'module-application',
                          'module-infrastructure',
                          'module-presentation',
                        ],
                        captured: {
                          moduleName: '!{{ from.element.captured.moduleName }}',
                        },
                      },
                    },
                  },
                ],
                message:
                  'Cross-module imports must go through the target module index.ts public API.',
              },
            ],
          },
        ],
      },
    },
    // S6.1 / T6.1.4 Tenancy guardrails:
    // 1. Disallow raw connection.collection() / db.collection() calls and hardcoded plan-code checks in modules
    {
      files: ['src/modules/**/*.ts'],
      ignores: ['src/**/*.spec.ts', 'src/modules/*/*.module.ts'],
      rules: {
        'no-restricted-syntax': [
          'error',
          {
            selector: "CallExpression[callee.property.name='collection']",
            message:
              'Raw connection.collection() / db.collection() bypasses tenant isolation; use TenantScopedRepository instead (T6.1.4).',
          },
          {
            selector:
              'BinaryExpression[operator=/^(===|!==|==|!=)$/][left.property.name=/^(planCode|plan_code)$/]',
            message:
              'Never compare plan codes directly; check feature keys via EntitlementService (docs/18 §5.1, T6.1.4).',
          },
          {
            selector:
              'BinaryExpression[operator=/^(===|!==|==|!=)$/][right.property.name=/^(planCode|plan_code)$/]',
            message:
              'Never compare plan codes directly; check feature keys via EntitlementService (docs/18 §5.1, T6.1.4).',
          },
        ],
      },
    },
    // 2. Restrict PlatformScope imports to platform, billing, workspaces, and auth modules only
    {
      files: ['src/modules/**/*.ts'],
      ignores: [
        'src/**/*.spec.ts',
        'src/modules/platform-admin/**/*.ts',
        'src/modules/billing/**/*.ts',
        'src/modules/workspaces/**/*.ts',
        'src/modules/auth/**/*.ts',
      ],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['**/platform-scope.util', '**/platform-scope.util.ts'],
                message:
                  'PlatformScope.run() may only be used in platform, billing, workspaces, or auth modules (T6.1.3/T6.1.4).',
              },
            ],
          },
        ],
      },
    },
    // Allow *.module.ts and *.spec.ts to wire/test infrastructure & domain together
    {
      files: ['src/modules/*/*.module.ts', 'src/**/*.spec.ts'],
      rules: {
        'boundaries/dependencies': 'off',
      },
    },
  ];
}
