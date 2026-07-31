import http from 'node:http';
import { app } from './app.js';
import { env } from './config/env.js';
import { verifyConnection } from './config/db.js';
import { initSockets } from './sockets/index.js';
import { logger } from './utils/logger.js';

const server = http.createServer(app);
initSockets(server);

async function start() {
  try {
    await verifyConnection();
    logger.info('MySQL Database connected successfully');
  } catch (err) {
    logger.warn(`Database connection warning: ${err.message}. Continuing server startup...`);
  }

  server.listen(env.port, () => {
    logger.info(`Server running on port ${env.port} in ${env.nodeEnv} mode`);
  });
}

start();
