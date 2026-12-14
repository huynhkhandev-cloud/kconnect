import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';
import { createStandardNamingConfig } from './eslint.naming.mjs';

/**
 * Shared base ESLint flat configuration for KConnect workspaces.
 * @param {object} [options]
 * @param {string} [options.tsconfigRootDir]
 * @param {boolean} [options.typeAware]
 * @param {boolean} [options.enforceNaming]
 */
export function createBaseEslintConfig(options = {}) {
  const { tsconfigRootDir, typeAware = false, enforceNaming = true } = options;

  const tsConfigs = typeAware
    ? tseslint.configs.recommendedTypeChecked
    : tseslint.configs.recommended;

  return tseslint.config(
    js.configs.recommended,
    ...tsConfigs,
    ...(typeAware && tsconfigRootDir
      ? [
          {
            languageOptions: {
              parserOptions: {
                projectService: true,
                tsconfigRootDir,
              },
            },
            rules: {
              '@typescript-eslint/no-floating-promises': 'error',
              '@typescript-eslint/no-misused-promises': 'error',
            },
          },
        ]
      : []),
    {
      rules: {
        'no-console': 'error',
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
        ],
        'max-depth': ['error', 4],
      },
    },
    ...(enforceNaming ? createStandardNamingConfig() : []),
    prettierConfig,
  );
}
