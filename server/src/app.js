import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import { verifyConnection, ensureSchema, sslMode } from './config/db.js';
import { redisStatus } from './config/redis.js';
import { corsOptions } from './config/cors.js';
import routes from './routes/index.js';
import { errorHandler, notFound } from './middleware/error.middleware.js';
import { formatError } from './utils/formatError.js';

export const app = express();

app.use(cors(corsOptions));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

/**
 * Always returns 200 so Render keeps the instance alive even while a
 * dependency is down - a non-2xx here makes the platform kill a container
 * that is otherwise serving fine. Connectivity and schema are reported
 * separately because they fail for very different reasons: `db: error` means
 * the host/credentials/network are wrong, while `db: ok` with
 * `schema: error` means we can log in but cannot create or read the tables
 * (typically a managed plan that denies DDL, or a missing database).
 */
app.get('/health', async (req, res) => {
  const codeOf = (err) => err?.code || err?.errors?.[0]?.code || formatError(err);

  let db = 'ok';
  let dbCode = null;
  let schema = 'skipped';
  let schemaCode = null;

  try {
    await verifyConnection();
  } catch (err) {
    db = 'error';
    dbCode = codeOf(err);
  }

  if (db === 'ok') {
    try {
      await ensureSchema();
      schema = 'ok';
    } catch (err) {
      schema = 'error';
      schemaCode = codeOf(err);
    }
  }

  res.json({
    status: 'ok',
    db,
    dbSsl: sslMode(),
    ...(dbCode ? { dbCode } : {}),
    schema,
    ...(schemaCode ? { schemaCode } : {}),
    redis: redisStatus(),
    allowedOrigins: env.clientOrigins,
    queue: redisStatus() === 'up' ? 'bullmq' : 'in-process',
    model: env.groq.model,
    hasGroqKey: Boolean(env.groq.apiKey),
    commit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) || null,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api', routes);

app.use(notFound);
app.use(errorHandler);
