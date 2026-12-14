import { createBaseEslintConfig } from '@kconnect/config/eslint';

export default [
  { ignores: ['dist/**', 'coverage/**'] },
  ...createBaseEslintConfig({
    tsconfigRootDir: import.meta.dirname,
    typeAware: true,
  }),
];
