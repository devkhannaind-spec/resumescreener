import http from 'node:http';
import { app } from './app.js';
import { env } from './config/env.js';
import { verifyConnection, ensureSchema } from './config/db.js';
import { isRedisAvailable } from './config/redis.js';
import { initSockets } from './sockets/index.js';
import { installProcessGuards } from './utils/processGuards.js';
import { logger } from './utils/logger.js';
import { formatError } from './utils/formatError.js';

installProcessGuards('api');

const server = http.createServer(app);

// Socket.IO only attaches handlers to the HTTP server - no remote I/O - so it
// is safe to wire up before listening. Its Redis subscription is started in
// the background by initSockets itself.
initSockets(server);

// Bind the port BEFORE touching MySQL or Redis.
//
// Render's free tier hibernates idle services. When a request arrives Render
// wakes the container and waits for it to accept connections; if the bind is
// slow, the request fails with `x-render-routing: hibernate-wake-error` and
// the API returns 503 to everyone. Awaiting a remote managed MySQL here cost
// ~13s whenever that database was slow or unreachable (connect timeout), so
// every wake after an idle period failed. Dependencies are warmed in the
// background instead; the DB layer connects lazily per request anyway, and
// /health reports the live status. See test/startup.test.js.
server.listen(env.port, () => {
  logger.info(`Server running on port ${env.port} in ${env.nodeEnv} mode`);
  warmDependencies();
});

async function warmDependencies() {
  try {
    await verifyConnection();
    await ensureSchema();
    logger.info('MySQL database connected and schema verified');
  } catch (err) {
    logger.warn(
      `Database not ready at startup: ${formatError(err)}. The API is serving; queries will retry per request.`,
      { code: err.code || err.errors?.[0]?.code || null },
    );
  }

  try {
    const redisUp = await isRedisAvailable();
    logger.info(
      redisUp
        ? 'Redis reachable; using BullMQ queue and Redis pub/sub'
        : 'Redis unreachable; using in-process queue and pub/sub',
    );
  } catch (err) {
    logger.warn(`Redis probe failed: ${formatError(err)}`);
  }
}

function shutdown(signal) {
  logger.info(`${signal} received, shutting down API server...`);
  server.close(() => process.exit(0));
  // Don't let a hung keep-alive connection block the container forever.
  setTimeout(() => process.exit(0), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
