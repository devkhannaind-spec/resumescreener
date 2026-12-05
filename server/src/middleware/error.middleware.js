import multer from 'multer';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { env } from '../config/env.js';
import { formatError } from '../utils/formatError.js';

const DB_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
  'ER_ACCESS_DENIED_ERROR',
  'ER_BAD_DB_ERROR',
  'ER_NO_SUCH_TABLE',
  'PROTOCOL_CONNECTION_LOST',
]);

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

  const errCode = err.code || err.errors?.[0]?.code;
  if (!(error instanceof ApiError) && DB_ERROR_CODES.has(errCode)) {
    const detail = formatError(err);
    logger.error('database error', { code: errCode, msg: detail });
    error = new ApiError(
      503,
      env.isProd
        ? 'Database service unavailable'
        : `Database error (${errCode}): ${detail}`,
    );
  }

  if (!(error instanceof ApiError)) {
    logger.error('unhandled error', { msg: formatError(err), stack: err.stack });
    error = new ApiError(500, 'Internal server error');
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
