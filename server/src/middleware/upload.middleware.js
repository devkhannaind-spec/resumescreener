import multer from 'multer';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const ALLOWED_MIMES = new Set([
  'application/pdf',
  'application/x-pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

const GENERIC_MIMES = new Set([
  'application/octet-stream',
  'binary/octet-stream',
  '',
]);

function isAllowedFile(file) {
  const mime = (file.mimetype || '').toLowerCase();
  if (ALLOWED_MIMES.has(mime)) return true;
  if (GENERIC_MIMES.has(mime)) {
    const name = (file.originalname || '').toLowerCase();
    return name.endsWith('.pdf') || name.endsWith('.docx');
  }
  return false;
}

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
    if (!isAllowedFile(file)) {
      return cb(ApiError.badRequest(`Unsupported file type: ${file.mimetype || file.originalname}`));
    }
    cb(null, true);
  },
});
