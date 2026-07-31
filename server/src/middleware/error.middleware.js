import multer from 'multer';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { env } from '../config/env.js';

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

  if (!(error instanceof ApiError)) {
    logger.error('unhandled error', { msg: err.message, stack: err.stack });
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