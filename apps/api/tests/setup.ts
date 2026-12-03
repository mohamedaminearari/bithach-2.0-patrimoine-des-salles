import { afterAll } from 'vitest';
import { pool } from '../src/config/database';

// Each test file gets its own module graph (and pool): close it to avoid leaking connections.
afterAll(async () => {
  await pool.end();
});
