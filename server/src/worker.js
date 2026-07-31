import { Worker } from 'bullmq';
import { SCREENING_QUEUE_NAME } from './queues/screening.queue.js';
import { processScreeningJob } from './jobs/screening.processor.js';
import { redisConnection } from './config/redis.js';
import { logger } from './utils/logger.js';

logger.info('Starting Resume Screener Background Worker...');

const worker = new Worker(SCREENING_QUEUE_NAME, processScreeningJob, {
  connection: redisConnection,
  concurrency: 5,
  limiter: {
    max: Number(process.env.GROQ_RATE_LIMIT_MAX) || 30,
    duration: Number(process.env.GROQ_RATE_LIMIT_DURATION_MS) || 60000,
  },
});

worker.on('completed', (job) => {
  logger.info(`Completed job #${job.id} for candidate #${job.data?.candidateId}`);
});

worker.on('failed', (job, err) => {
  logger.error(`Job #${job?.id} failed with error: ${err.message}`);
});

process.on('SIGINT', async () => {
  logger.info('Shutting down worker...');
  await worker.close();
  process.exit(0);
});
