import Redis from 'ioredis';
import { env } from './env';
import { logger } from '../shared/utils/logger';

/**
 * Redis is an accelerator, never a source of truth. Every helper degrades gracefully:
 * when Redis is down or disabled, cache reads miss and writes are skipped.
 */
let client: Redis | null = null;
let ready = false;

export function getRedis(): Redis | null {
  if (!env.REDIS_ENABLED) return null;
  if (!client) {
    client = new Redis(env.REDIS_URL, {
      lazyConnect: false,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (times) => Math.min(times * 500, 5_000),
    });
    client.on('ready', () => {
      ready = true;
      logger.info('Redis connected');
    });
    client.on('end', () => {
      ready = false;
    });
    client.on('error', (err) => {
      if (ready) logger.warn({ err: err.message }, 'Redis error');
      ready = false;
    });
  }
  return client;
}

export function isRedisReady(): boolean {
  return ready;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const redis = getRedis();
  if (!redis || !ready) return null;
  try {
    const raw = await redis.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  const redis = getRedis();
  if (!redis || !ready) return;
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch {
    /* cache is best effort */
  }
}

/** Deletes every key matching one of the given prefixes (uses SCAN, safe on large keyspaces). */
export async function cacheInvalidate(...prefixes: string[]): Promise<void> {
  const redis = getRedis();
  if (!redis || !ready) return;
  try {
    for (const prefix of prefixes) {
      let cursor = '0';
      do {
        const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 200);
        cursor = next;
        if (keys.length) await redis.del(...keys);
      } while (cursor !== '0');
    }
  } catch {
    /* best effort */
  }
}

/** Read-through cache helper. */
export async function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const hit = await cacheGet<T>(key);
  if (hit !== null) return hit;
  const value = await load();
  await cacheSet(key, value, ttlSeconds);
  return value;
}

/** Short-lived distributed lock (SET NX PX). Returns true when the lock was acquired or Redis is unavailable. */
export async function tryLock(key: string, ttlMs: number): Promise<boolean> {
  const redis = getRedis();
  if (!redis || !ready) return true;
  try {
    const res = await redis.set(`lock:${key}`, '1', 'PX', ttlMs, 'NX');
    return res === 'OK';
  } catch {
    return true;
  }
}

export async function closeRedis(): Promise<void> {
  if (client) {
    const c = client;
    client = null;
    ready = false;
    await c.quit().catch(() => c.disconnect());
  }
}

export const CACHE_KEYS = {
  buildings: 'cache:buildings',
  departments: 'cache:departments',
  equipment: 'cache:equipment',
  priorityRules: 'cache:priority-rules',
  roomSearch: 'cache:rooms:search:',
} as const;
