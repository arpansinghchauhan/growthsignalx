/* global process */
/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  // Unattended runs set GSX_TEST_WORKERS to keep the worker pool small on a shared machine.
  ...(process.env.GSX_TEST_WORKERS ? { maxWorkers: Number(process.env.GSX_TEST_WORKERS) } : {}),
  roots: ['<rootDir>/src'],
  setupFiles: ['<rootDir>/jest.setup.ts'],
  testRegex: '\\.spec\\.ts$',
  transform: { '^.+\\.ts$': ['ts-jest', { diagnostics: { ignoreCodes: [151002] } }] },
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.spec.ts',
    '!src/**/tests/**',
    '!src/core/database/generated/**',
  ],
};
