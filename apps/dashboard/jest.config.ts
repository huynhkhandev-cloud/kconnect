import type { Config } from 'jest';
import nextJest from 'next/jest.js';

const createJestConfig = nextJest({
  dir: './',
});

const customConfig: Config = {
  testEnvironment: 'jsdom',
  maxWorkers: '50%',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  testMatch: ['<rootDir>/src/**/*.(spec|test).{ts,tsx}'],
  collectCoverageFrom: [
    'src/lib/**/*.{ts,tsx}',
    'src/components/ui/**/*.{ts,tsx}',
    'src/features/auth/components/Can.tsx',
    'src/features/shell/components/AppShell.tsx',
    '!src/**/*.d.ts',
    '!src/**/index.ts',
  ],
};

const baseConfig = createJestConfig(customConfig);

export default async function jestConfig(): Promise<Config> {
  const resolved = await baseConfig();
  return {
    ...resolved,
    transformIgnorePatterns: [
      '/node_modules/(?!(next-intl|use-intl|intl-messageformat|@formatjs)/)',
      '^.+\\.module\\.(css|sass|scss)$',
    ],
  };
}
