import type { Config } from 'jest';

const config: Config = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.ts$': 'ts-jest',
  },
  collectCoverageFrom: ['src/**/*.ts', '!src/index.ts', '!src/loader/**', '!src/**/*.types.ts'],
  coverageThreshold: {
    global: {
      lines: 80,
    },
  },
  coverageDirectory: './coverage',
  testEnvironment: 'jsdom',
};

export default config;
