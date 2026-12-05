import { EventEmitter } from 'node:events';
import Redis from 'ioredis';
import { env } from '../config/env.js';
import { buildRedisOptions, isRedisAvailable } from '../config/redis.js';
import { logger } from '../utils/logger.js';
import { formatError } from '../utils/formatError.js';

const CHANNEL = 'batch:progress';
const localBus = new EventEmitter();

let publisher = null;

async function getPublisher() {
  if (!(await isRedisAvailable())) return null;
  if (!publisher) {
    publisher = new Redis(env.redisUrl, buildRedisOptions());
    publisher.on('error', (err) => {
      logger.error('Redis publisher error', { error: formatError(err) });
    });
  }
  return publisher;
}

export async function publishBatchProgress(payload) {
  const pub = await getPublisher();
  if (pub) {
    await pub.publish(CHANNEL, JSON.stringify(payload));
  } else {
    localBus.emit(CHANNEL, payload);
  }
}

export async function subscribeBatchProgress(handler) {
  if (!(await isRedisAvailable())) {
    localBus.on(CHANNEL, handler);
    return {
      close: () => localBus.off(CHANNEL, handler),
    };
  }

  const subscriber = new Redis(env.redisUrl, buildRedisOptions());
  subscriber.on('error', (err) => {
    logger.error('Redis subscriber error', { error: formatError(err) });
  });
  subscriber.subscribe(CHANNEL);
  subscriber.on('message', (channel, message) => {
    if (channel !== CHANNEL) return;
    try {
      handler(JSON.parse(message));
    } catch {
      // ignore malformed payloads
    }
  });
  return subscriber;
}
