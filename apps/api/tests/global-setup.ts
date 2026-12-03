import { Client } from 'pg';
import { runMigrations } from '../../../database/migrate';

/**
 * Recreates the test database from scratch and applies every migration, so each run
 * starts from the real schema (exclusion constraints, enums, triggers…).
 */
export default async function globalSetup() {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  const dbName = url.pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(dbName) || !dbName.includes('test')) {
    throw new Error(`Refusing to recreate database "${dbName}": its name must contain "test"`);
  }
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${dbName}`);
  } finally {
    await client.end();
  }
  await runMigrations(url.toString(), () => undefined);
}
