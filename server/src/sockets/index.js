import { Server } from 'socket.io';
import { isAllowedOrigin } from '../config/cors.js';
import { subscribeBatchProgress } from '../queues/pubsub.js';
import { logger } from '../utils/logger.js';

let io = null;

export function initSockets(httpServer) {
  io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (isAllowedOrigin(origin)) return callback(null, true);
        callback(new Error(`Origin ${origin} is not allowed by CORS`));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  io.on('connection', (socket) => {
    logger.info(`WebSocket client connected: ${socket.id}`);

    socket.on('join-batch', (batchId) => {
      if (batchId) {
        socket.join(`batch:${batchId}`);
        logger.info(`Socket ${socket.id} joined room batch:${batchId}`);
      }
    });

    socket.on('leave-batch', (batchId) => {
      if (batchId) {
        socket.leave(`batch:${batchId}`);
        logger.info(`Socket ${socket.id} left room batch:${batchId}`);
      }
    });

    socket.on('disconnect', () => {
      logger.info(`WebSocket client disconnected: ${socket.id}`);
    });
  });

  subscribeBatchProgress((data) => {
    if (io && data.batchId) {
      io.to(`batch:${data.batchId}`).emit('batch:update', data);
    }
  }).catch((err) => {
    logger.error('Failed to subscribe to batch progress', { error: err.message });
  });

  return io;
}

export function getIO() {
  if (!io) {
    throw new Error('Socket.IO not initialized');
  }
  return io;
}
