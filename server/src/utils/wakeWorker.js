import { env } from '../config/env.js';
import { logger } from './logger.js';

// Fire-and-forget: never awaited by callers, never throws. Only exists to
// nudge a spun-down Render worker instance back awake after a job is
// enqueued - see env.js for why this is needed at all.
export function wakeWorker() {
  if (!env.workerUrl) return;
  fetch(`${env.workerUrl}/health`).catch((err) => {
    logger.warn('Worker wake-ping failed', { error: err.message });
  });
}
