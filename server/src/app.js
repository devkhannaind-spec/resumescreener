import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import { verifyConnection } from './config/db.js';
import routes from './routes/index.js';
import { errorHandler, notFound } from './middleware/error.middleware.js';
import { formatError } from './utils/formatError.js';

export const app = express();

app.use(cors({ origin: env.clientOrigin, credentials: true }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get('/health', async (req, res) => {
  let db = 'ok';
  let dbCode = null;
  try {
    await verifyConnection();
  } catch (err) {
    db = 'error';
    dbCode = err.code || err.errors?.[0]?.code || formatError(err);
  }
  res.json({ status: 'ok', db, ...(dbCode ? { dbCode } : {}), timestamp: new Date().toISOString() });
});

app.use('/api', routes);

app.use(notFound);
app.use(errorHandler);
