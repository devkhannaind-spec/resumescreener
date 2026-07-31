import multer from 'multer';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const ALLOWED = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

// Memory storage: files go straight from the request to Cloudinary without
// touching local disk, which keeps the container stateless.
const storage = multer.memoryStorage();

export const upload = multer({
  storage,
  limits: {
    fileSize: env.limits.maxFileBytes,
    files: env.limits.maxFiles,
  },
  fileFilter(req, file, cb) {
    if (!ALLOWED.has(file.mimetype)) {
      return cb(ApiError.badRequest(`Unsupported file type: ${file.mimetype}`));
    }
    cb(null, true);
  },
});