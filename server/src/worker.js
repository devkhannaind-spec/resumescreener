import http from 'node:http';
import { Worker } from 'bullmq';
import { SCREENING_QUEUE_NAME } from './queues/screening.queue.js';
import { processScreeningJob } from './jobs/screening.processor.js';
import { getRedisConnection, isRedisAvailable } from './config/redis.js';
import { logger } from './utils/logger.js';

logger.info('Starting Resume Screener Background Worker...');

// Render's free tier only runs "Web Service" types, not background workers -
// this HTTP server exists purely so the worker can be deployed as one and
// pass Render's health check. It serves no application traffic.
const healthServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'ok' }));
});
healthServer.listen(process.env.PORT || 5001, () => {
  logger.info(`Worker health server listening on port ${process.env.PORT || 5001}`);
});

let worker = null;

async function startWorker() {
  if (!(await isRedisAvailable())) {
    logger.warn('Redis is unavailable; skipping BullMQ worker startup (API server processes jobs in-process).');
    return;
  }

  worker = new Worker(SCREENING_QUEUE_NAME, processScreeningJob, {
    connection: getRedisConnection(),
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
}

startWorker();

process.on('SIGINT', async () => {
  logger.info('Shutting down worker...');
  if (worker) await worker.close();
  healthServer.close();
  process.exit(0);
});
