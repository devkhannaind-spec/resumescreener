import { env } from './env.js';

const LOCALHOST = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * Vite picks the next free port when its default is taken (5173 -> 5174), and
 * a hard-coded single origin turns that into an opaque CORS failure in the
 * browser while curl keeps working. Outside production any localhost port is
 * accepted; in production only the configured origins are, and CLIENT_ORIGIN
 * may list several separated by commas.
 */
export function isAllowedOrigin(origin) {
  // No Origin header: curl, same-origin navigation, server-to-server.
  if (!origin) return true;
  const clean = origin.replace(/\/$/, '');
  if (env.clientOrigins.includes(clean)) return true;
  if (!env.isProd && LOCALHOST.test(clean)) return true;
  return false;
}

export const corsOptions = {
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) return callback(null, true);
    callback(new Error(`Origin ${origin} is not allowed by CORS`));
  },
  credentials: true,
};
