import http from 'node:http';
import { app } from './app.js';
import { env } from './config/env.js';
import { verifyConnection, ensureSchema } from './config/db.js';
import { isRedisAvailable } from './config/redis.js';
import { initSockets } from './sockets/index.js';
import { logger } from './utils/logger.js';
import { formatError } from './utils/formatError.js';

const server = http.createServer(app);

async function start() {
  try {
    await verifyConnection();
    await ensureSchema();
    logger.info('MySQL Database connected and schema verified');
  } catch (err) {
    logger.warn(`Database connection warning: ${formatError(err)}. Continuing server startup...`);
  }

  await isRedisAvailable();
  initSockets(server);

  server.listen(env.port, () => {
    logger.info(`Server running on port ${env.port} in ${env.nodeEnv} mode`);
  });
}

start();
