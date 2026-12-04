import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

// Load the monorepo root .env in local development (never overrides real environment variables).
const rootEnv = path.resolve(__dirname, '../../../../.env');
if (existsSync(rootEnv)) {
  try {
    process.loadEnvFile(rootEnv);
  } catch {
    /* ignore */
  }
}

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const csv = (defaultValue: string) =>
  z
    .string()
    .default(defaultValue)
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.string().min(1),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).default(20),

  REDIS_URL: z.string().default('redis://localhost:6379'),
  REDIS_ENABLED: bool.default(true),
  SOCKET_REDIS_ADAPTER: bool.default(false),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).default(7),
  COOKIE_SECURE: bool.default(false),

  CORS_ORIGINS: csv('http://localhost:3000'),
  PUBLIC_WEB_URL: z.string().default('http://localhost:3000'),
  /** Base URL used to build local-storage signed download links (served through the web proxy). */
  PUBLIC_API_URL: z.string().default('http://localhost:3000'),

  APP_TIMEZONE: z.string().default('Africa/Algiers'),
  OPENING_HOUR: z.coerce.number().int().min(0).max(23).default(8),
  CLOSING_HOUR: z.coerce.number().int().min(1).max(24).default(19),
  /** ISO weekday numbers (0 = Sunday … 6 = Saturday) excluded from time suggestions. */
  CLOSED_WEEKDAYS: csv('5').transform((v) => v.map(Number).filter((n) => n >= 0 && n <= 6)),

  REGISTRATION_ENABLED: bool.default(true),
  /** Optional e-mail domain restriction for self-registration (e.g. univ-r13.test). */
  REGISTRATION_EMAIL_DOMAIN: z.string().default(''),

  STORAGE_DRIVER: z.enum(['s3', 'local']).default('s3'),
  S3_ENDPOINT: z.string().default('http://localhost:9000'),
  S3_PUBLIC_ENDPOINT: z.string().default('http://localhost:9000'),
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY: z.string().default('rustfsadmin'),
  S3_SECRET_KEY: z.string().default('rustfsadmin'),
  S3_BUCKET: z.string().default('r13-attachments'),
  S3_FORCE_PATH_STYLE: bool.default(true),
  /** Fall back to local storage automatically when the S3 endpoint is unreachable at startup. */
  STORAGE_FALLBACK_LOCAL: bool.default(true),
  LOCAL_STORAGE_DIR: z.string().default('./storage'),
  UPLOAD_MAX_BYTES: z.coerce.number().int().min(1024).default(5 * 1024 * 1024),
  SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

  RATE_LIMIT_ENABLED: bool.default(true),
  JOBS_ENABLED: bool.default(true),

  /** N-02: SMTP server for maintenance escalation e-mails (Mailpit in Docker Compose). Empty host = e-mails stay in the outbox. */
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_SECURE: bool.default(false),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
  MAIL_FROM: z.string().default('R13 Patrimoine <no-reply@univ-r13.test>'),

  /** Demo clock (« avancer l'horloge ») — never enabled in production unless explicitly set. */
  DEMO_CLOCK_ENABLED: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', z.treeifyError(parsed.error));
  throw new Error('Invalid environment configuration');
}

export const env = parsed.data;
export type Env = typeof env;
export const isProduction = env.NODE_ENV === 'production';
export const demoClockEnabled =
  env.DEMO_CLOCK_ENABLED === undefined ? !isProduction : ['1', 'true', 'yes', 'on'].includes(env.DEMO_CLOCK_ENABLED.toLowerCase());
export const isTest = env.NODE_ENV === 'test';
