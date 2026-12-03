import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const configDir = path.dirname(fileURLToPath(import.meta.url));
const rootEnv = path.resolve(configDir, '../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ?? 'postgres://r13:r13devpass@localhost:5432/r13_test';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/global-setup.ts'],
    setupFiles: ['./tests/setup.ts'],
    // Integration tests share one PostgreSQL database: run files sequentially.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: testDatabaseUrl,
      TEST_DATABASE_URL: testDatabaseUrl,
      REDIS_ENABLED: 'false',
      RATE_LIMIT_ENABLED: 'false',
      JOBS_ENABLED: 'false',
      STORAGE_DRIVER: 'local',
      LOCAL_STORAGE_DIR: path.join(tmpdir(), 'r13-test-storage'),
      JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-0123456789',
      APP_TIMEZONE: 'Africa/Algiers',
      CLOSED_WEEKDAYS: '',
      REGISTRATION_EMAIL_DOMAIN: '',
    },
  },
});
