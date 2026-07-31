import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { findUserById } from '../models/user.model.js';

export const authenticateUser = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) throw ApiError.unauthorized('Missing bearer token');

  let payload;
  try {
    payload = jwt.verify(token, env.jwt.secret);
  } catch {
    throw ApiError.unauthorized('Invalid or expired token');
  }

  // Hit the DB so a deleted user's still-valid token stops working immediately.
  const user = await findUserById(payload.id);
  if (!user) throw ApiError.unauthorized('User no longer exists');

  req.user = user;
  next();
});