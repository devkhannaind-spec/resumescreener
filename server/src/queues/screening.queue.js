import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export const SCREENING_QUEUE_NAME = 'screening_queue';

export const screeningQueue = new Queue(SCREENING_QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    removeOnComplete: 1000,
    removeOnFail: 5000,
  },
});
