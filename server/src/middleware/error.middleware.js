import multer from 'multer';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { env } from '../config/env.js';
import { formatError } from '../utils/formatError.js';

// Network-level failures reaching the database host.
const DB_NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'EAI_AGAIN',
]);

/**
 * Previously this was a short hand-written allowlist, so any MySQL error
 * outside it (a denied CREATE TABLE, an exhausted connection cap, a blocked
 * host) fell through to a generic 500 "Internal server error" with the real
 * cause stripped in production - which is what made the failing /auth/register
 * call impossible to diagnose from the outside. mysql2 tags every server-side
 * error with an `ER_*`/`PROTOCOL_*` code and a `sqlState`, so detect the whole
 * family instead of guessing which members matter.
 */
function dbErrorCodeOf(err) {
  const code = err?.code || err?.errors?.[0]?.code || null;
  if (code && (DB_NETWORK_CODES.has(code) || /^(ER_|PROTOCOL_)/.test(code))) return code;
  if (err?.sqlState) return code || `SQLSTATE_${err.sqlState}`;
  return null;
}

export function notFound(req, res, next) {
  next(ApiError.notFound(`Route ${req.method} ${req.originalUrl} not found`));
}

export function errorHandler(err, req, res, next) {
  let error = err;

  if (err instanceof multer.MulterError) {
    const map = {
      LIMIT_FILE_SIZE: `File exceeds ${env.limits.maxFileBytes / 1024 / 1024}MB`,
      LIMIT_FILE_COUNT: `Cannot upload more than ${env.limits.maxFiles} files`,
      LIMIT_UNEXPECTED_FILE: 'Unexpected field name, expected "resumes"',
    };
    error = ApiError.badRequest(map[err.code] || 'Upload failed');
  }

  if (err.code === 'ER_DUP_ENTRY') {
    error = ApiError.conflict('Record already exists');
  }

  if (err.type === 'entity.parse.failed') {
    error = ApiError.badRequest('Invalid JSON body');
  }

  const errCode = dbErrorCodeOf(err);
  if (!(error instanceof ApiError) && errCode) {
    const detail = formatError(err);
    logger.error('database error', { code: errCode, msg: detail, sqlState: err.sqlState });
    error = new ApiError(
      503,
      env.isProd
        ? 'Database service unavailable'
        : `Database error (${errCode}): ${detail}`,
      // The bare error code is not sensitive and is the single most useful
      // thing to have when debugging a deployed instance, so it ships in
      // production too. The message and stack stay server-side.
      { dbCode: errCode },
    );
  }

  if (!(error instanceof ApiError)) {
    logger.error('unhandled error', { msg: formatError(err), code: err.code, stack: err.stack });
    error = new ApiError(
      500,
      'Internal server error',
      err.code ? { code: err.code } : null,
    );
  } else if (error.statusCode >= 500) {
    logger.error(error.message, { stack: err.stack });
  }

  res.status(error.statusCode).json({
    success: false,
    message: error.message,
    ...(error.details ? { details: error.details } : {}),
    ...(env.isProd ? {} : { stack: err.stack }),
  });
}
