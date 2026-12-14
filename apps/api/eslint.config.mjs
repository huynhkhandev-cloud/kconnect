import { join } from 'node:path';
import { createBaseEslintConfig } from '@kconnect/config/eslint';
import { createApiBoundariesConfig } from '@kconnect/config/eslint-boundaries';

export default [
  { ignores: ['dist/**', 'coverage/**'] },
  ...createBaseEslintConfig({
    tsconfigRootDir: import.meta.dirname,
    typeAware: true,
  }),
  ...createApiBoundariesConfig({
    rootDir: import.meta.dirname,
    tsconfigPath: join(import.meta.dirname, 'tsconfig.json'),
  }),
];
