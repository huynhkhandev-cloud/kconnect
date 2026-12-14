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
                        source: ['mongoose', 'express', 'socket.io'],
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
              // 3. Presentation layer: presentation -> application -> domain (never infrastructure)
              {
                from: { element: { types: 'module-presentation' } },
                disallow: [
                  {
                    to: {
                      element: {
                        types: ['module-infrastructure', 'shared-infra'],
                      },
                    },
                  },
                ],
                message:
                  'Presentation layer must call application use cases, not infrastructure directly.',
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
    // Allow *.module.ts and *.spec.ts to wire/test infrastructure & domain together
    {
      files: ['src/modules/*/*.module.ts', 'src/**/*.spec.ts'],
      rules: {
        'boundaries/dependencies': 'off',
      },
    },
  ];
}
