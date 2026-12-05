import { Queue } from 'bullmq';
import { getRedisConnection, isRedisAvailable } from '../config/redis.js';
import { processScreeningJob } from '../jobs/screening.processor.js';
import { logger } from '../utils/logger.js';
import { formatError } from '../utils/formatError.js';

export const SCREENING_QUEUE_NAME = 'screening_queue';

const MAX_ATTEMPTS = 3;
const BACKOFF_BASE_MS = 2000;
const LOCAL_CONCURRENCY = 5;

let bullQueue = null;
const localPending = [];
let localActiveCount = 0;

function getBullQueue() {
  if (!bullQueue) {
    bullQueue = new Queue(SCREENING_QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: MAX_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: BACKOFF_BASE_MS,
        },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    });
  }
  return bullQueue;
}

function drainLocalQueue() {
  while (localActiveCount < LOCAL_CONCURRENCY && localPending.length > 0) {
    const task = localPending.shift();
    localActiveCount++;
    runLocalJob(task).finally(() => {
      localActiveCount--;
      drainLocalQueue();
    });
  }
}

async function runLocalJob({ name, data, attemptsMade = 0 }) {
  try {
    await processScreeningJob({
      id: name,
      data,
      attemptsMade,
      opts: { attempts: MAX_ATTEMPTS },
    });
  } catch (err) {
    const nextAttempt = attemptsMade + 1;
    if (nextAttempt < MAX_ATTEMPTS) {
      const delayMs = BACKOFF_BASE_MS * 2 ** attemptsMade;
      logger.warn(`Retrying in-process job ${name} (attempt ${nextAttempt + 1}/${MAX_ATTEMPTS}) in ${delayMs}ms: ${formatError(err)}`);
      setTimeout(() => {
        localPending.push({ name, data, attemptsMade: nextAttempt });
        drainLocalQueue();
      }, delayMs);
    } else {
      logger.error(`In-process job ${name} failed permanently: ${formatError(err)}`);
    }
  }
}

export async function enqueueScreeningJob(name, data) {
  if (await isRedisAvailable()) {
    return getBullQueue().add(name, data);
  }

  localPending.push({ name, data, attemptsMade: 0 });
  queueMicrotask(drainLocalQueue);
  return { id: name, mode: 'in-process' };
}
