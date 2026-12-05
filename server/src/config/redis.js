import Redis from 'ioredis';
import { env } from './env.js';
import { logger } from '../utils/logger.js';
import { formatError } from '../utils/formatError.js';

let redisConnectionInstance = null;
let redisAvailable = null;

export function buildRedisOptions(extra = {}) {
  const isTls = typeof env.redisUrl === 'string' && env.redisUrl.startsWith('rediss://');
  return {
    ...(isTls ? { tls: { rejectUnauthorized: false } } : {}),
    ...extra,
  };
}

export async function isRedisAvailable(timeoutMs = 1500) {
  if (redisAvailable !== null) return redisAvailable;

  if (!env.redisUrl || env.redisUrl === 'disabled' || env.redisUrl === 'memory') {
    redisAvailable = false;
    return false;
  }

  const probe = new Redis(
    env.redisUrl,
    buildRedisOptions({
      lazyConnect: true,
      maxRetriesPerRequest: 0,
      enableReadyCheck: false,
      connectTimeout: timeoutMs,
      retryStrategy: () => null,
    }),
  );

  // Prevent Node's unhandled 'error' event crash while probing.
  probe.on('error', () => {});

  try {
    await probe.connect();
    await probe.ping();
    redisAvailable = true;
  } catch (err) {
    redisAvailable = false;
    logger.warn(`Redis unavailable at ${env.redisUrl} (${formatError(err)}); using in-process queue & pub/sub`);
  } finally {
    probe.disconnect();
  }

  return redisAvailable;
}

/**
 * Synchronous, non-blocking view of the cached probe result - safe to call
 * from /health without opening a socket. 'unknown' means the probe has not
 * run yet (the API warms it in the background just after startup).
 */
export function redisStatus() {
  if (redisAvailable === null) return 'unknown';
  return redisAvailable ? 'up' : 'down';
}

export function getRedisConnection() {
  if (!redisConnectionInstance) {
    redisConnectionInstance = new Redis(
      env.redisUrl,
      buildRedisOptions({
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      }),
    );
    redisConnectionInstance.on('connect', () => {
      logger.info('Connected to Redis');
    });
    redisConnectionInstance.on('error', (err) => {
      logger.error('Redis connection error', { error: formatError(err) });
    });
  }
  return redisConnectionInstance;
}
