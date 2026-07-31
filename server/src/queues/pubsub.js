import Redis from 'ioredis';
import { env } from '../config/env.js';

const CHANNEL = 'batch:progress';

// The worker and API run as separate processes/containers, so an in-memory
// EventEmitter can't carry progress events from one to the other - only
// Redis pub/sub (or something equivalent) crosses that boundary.
let publisher = null;
function getPublisher() {
  if (!publisher) publisher = new Redis(env.redisUrl);
  return publisher;
}

export async function publishBatchProgress(payload) {
  await getPublisher().publish(CHANNEL, JSON.stringify(payload));
}

export function subscribeBatchProgress(handler) {
  const subscriber = new Redis(env.redisUrl);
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
