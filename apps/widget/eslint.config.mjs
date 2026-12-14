import { createBaseEslintConfig } from '@kconnect/config/eslint';

export default [
  { ignores: ['dist/**', 'coverage/**', 'scripts/**'] },
  ...createBaseEslintConfig({
    tsconfigRootDir: import.meta.dirname,
    typeAware: true,
  }),
];
