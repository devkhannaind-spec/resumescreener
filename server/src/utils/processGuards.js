import { logger } from './logger.js';
import { formatError } from './formatError.js';

/**
 * Without these, a single stray rejection anywhere (a dropped MySQL pool
 * connection, an un-awaited fire-and-forget call) terminates the Node process.
 * On Render's free tier that means the instance dies and the next request gets
 * a 502, then 503s while it tries to come back - which is exactly the failure
 * that took the API down after a request errored.
 *
 * An unhandled rejection is logged and swallowed: one bad request must not take
 * down every other user's connection. An uncaught exception leaves the process
 * in an undefined state, so it is logged and the process exits non-zero to let
 * the platform restart it cleanly.
 */
export function installProcessGuards(label = 'process') {
  process.on('unhandledRejection', (reason) => {
    logger.error(`[${label}] unhandled promise rejection - continuing`, {
      error: formatError(reason),
      code: reason?.code || null,
      stack: reason?.stack || null,
    });
  });

  process.on('uncaughtException', (err) => {
    logger.error(`[${label}] uncaught exception - exiting for a clean restart`, {
      error: formatError(err),
      code: err?.code || null,
      stack: err?.stack || null,
    });
    // Give the log line a tick to flush before the process goes away.
    setTimeout(() => process.exit(1), 100).unref();
  });
}
