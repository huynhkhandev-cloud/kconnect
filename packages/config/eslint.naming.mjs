import checkFile from 'eslint-plugin-check-file';

export const ALLOWED_FILE_TYPES = [
  'module',
  'controller',
  'gateway',
  'service',
  'use-case',
  'query',
  'entity',
  'value-object',
  'repository',
  'mongo-repository',
  'schema',
  'mapper',
  'presenter',
  'dto',
  'event',
  'listener',
  'strategy',
  'adapter',
  'port',
  'guard',
  'pipe',
  'interceptor',
  'filter',
  'decorator',
  'job',
  'config',
  'constants',
  'types',
  'util',
  'client',
  'emitter',
  'component',
  'entry',
  'api',
  'store',
  'realtime',
  'policy',
  'clock',
  'factory',
  'fake',
  'middleware',
  'migration',
  'spec',
  'e2e-spec',
];

const TYPE_GROUP = ALLOWED_FILE_TYPES.join('|');

/**
 * Matches `<kebab-case>.<type>` (with optional `.spec` or `.e2e-spec`).
 * Rejects camelCase (`usersService.ts`) and double-type suffixes (`users.module.service.ts`).
 */
export const KEBAB_NAME_TYPE_PATTERN = `+([a-z0-9])*(-+([a-z0-9])).@(${TYPE_GROUP})?(.@(spec|e2e-spec))`;

export function createStandardNamingConfig() {
  return [
    {
      files: ['src/**/*.ts', 'test/**/*.ts'],
      plugins: {
        'check-file': checkFile,
      },
      rules: {
        'check-file/filename-naming-convention': [
          'error',
          {
            'src/**/!(index|main).ts': KEBAB_NAME_TYPE_PATTERN,
            'test/**/*.ts': KEBAB_NAME_TYPE_PATTERN,
          },
          { ignoreMiddleExtensions: false },
        ],
        'check-file/folder-naming-convention': [
          'error',
          {
            'src/**/': 'KEBAB_CASE',
            'test/**/': 'KEBAB_CASE',
          },
        ],
      },
    },
  ];
}

export function createDashboardNamingConfig() {
  return [
    {
      files: ['src/**/*.{ts,tsx}'],
      plugins: {
        'check-file': checkFile,
      },
      rules: {
        'check-file/filename-naming-convention': [
          'error',
          {
            'src/components/**/*.tsx': '+([A-Z]*([a-z0-9]))?(.@(spec|test))',
            'src/features/*/components/**/*.tsx': '+([A-Z]*([a-z0-9]))?(.@(spec|test))',
            'src/features/*/hooks/**/*.ts': 'use+([A-Z])*([a-zA-Z0-9])?(.@(spec|test))',
            'src/hooks/**/*.ts': 'use+([A-Z])*([a-zA-Z0-9])?(.@(spec|test))',
            'src/features/*/!(components|hooks)/**/!(index).ts': KEBAB_NAME_TYPE_PATTERN,
            'src/lib/**/!(index).ts': KEBAB_NAME_TYPE_PATTERN,
          },
          { ignoreMiddleExtensions: false },
        ],
        'check-file/folder-naming-convention': [
          'error',
          {
            'src/app/**/': 'NEXT_JS_APP_ROUTER_CASE',
            'src/!(app)/**/': 'KEBAB_CASE',
          },
        ],
      },
    },
  ];
}
