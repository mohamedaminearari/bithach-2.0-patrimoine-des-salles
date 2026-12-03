import { Pool, type PoolClient, type QueryResultRow, types } from 'pg';
import { env } from './env';
import { logger } from '../shared/utils/logger';

// int8 (COUNT(*), SUM) -> number, numeric -> number. Values stay far below 2^53 in this domain.
types.setTypeParser(20, (v) => Number.parseInt(v, 10));
types.setTypeParser(1700, (v) => Number.parseFloat(v));

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: env.DATABASE_POOL_MAX,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

pool.on('error', (err) => logger.error({ err }, 'Unexpected PostgreSQL pool error'));

/** Anything able to run a query: the pool or a transaction client. */
export type Queryable = Pick<Pool, 'query'> | PoolClient;

export async function query<T extends QueryResultRow = QueryResultRow>(
  db: Queryable,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await db.query<T>(text, params);
  return result.rows;
}

export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  db: Queryable,
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  const result = await db.query<T>(text, params);
  return result.rows[0] ?? null;
}

export interface Tx {
  client: PoolClient;
  /** Registers a side effect (socket emit, cache invalidation…) executed only after a successful COMMIT. */
  afterCommit(fn: () => unknown): void;
}

/**
 * Runs `fn` inside a transaction. Side effects registered with `tx.afterCommit`
 * run after COMMIT succeeds, so real-time events never announce rolled-back data.
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  const callbacks: (() => unknown)[] = [];
  let result: T;
  try {
    await client.query('BEGIN');
    result = await fn({ client, afterCommit: (cb) => callbacks.push(cb) });
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  for (const cb of callbacks) {
    try {
      await cb();
    } catch (err) {
      logger.error({ err }, 'afterCommit callback failed');
    }
  }
  return result;
}

export async function checkDatabase(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
