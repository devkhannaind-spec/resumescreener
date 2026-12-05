import dotenv from 'dotenv';

dotenv.config();

const required = [
  'DB_HOST',
  'DB_USER',
  'DB_PASSWORD',
  'DB_NAME',
  'JWT_SECRET',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
];

const missing = required.filter((key) => !process.env[key]);

if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 5000,
  // Comma-separated, so one deployment can serve a production domain plus
  // preview deployments (e.g. Vercel preview URLs) without a code change.
  clientOrigins: (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean),

  db: {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: process.env.DB_SSL === 'true',
  },

  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',

  // On Render's free tier the worker is deployed as a web service (no free
  // background-worker type) and spins down after 15 minutes of no HTTP
  // traffic. A job landing in Redis isn't "traffic" from Render's point of
  // view, so a sleeping worker would never wake up on its own - this lets
  // the API nudge it awake right after enqueueing. Unset locally, where the
  // worker container is always running anyway.
  workerUrl: process.env.WORKER_URL || null,

  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  },

  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
  },

  groq: {
    apiKey: process.env.GROQ_API_KEY,
    model: process.env.GROQ_MODEL || 'qwen/qwen3.8-27b',
  },

  limits: {
    maxFiles: Number(process.env.MAX_FILES_PER_BATCH) || 100,
    maxFileBytes: (Number(process.env.MAX_FILE_SIZE_MB) || 5) * 1024 * 1024,
  },

  isProd: process.env.NODE_ENV === 'production',
};