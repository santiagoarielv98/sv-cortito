import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['apps/*/src/**/*.test.ts'],
          exclude: ['**/*.integration.test.ts'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['apps/*/src/**/*.integration.test.ts'],
          globalSetup: ['apps/api/src/test-support/integration-global-setup.ts'],
          // Comparten una única base de datos: en serie para que no se pisen.
          fileParallelism: false,
        },
      },
    ],
  },
});
