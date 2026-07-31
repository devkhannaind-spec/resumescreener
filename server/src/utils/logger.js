const levels = { error: 0, warn: 1, info: 2, debug: 3 };
const active = levels[process.env.LOG_LEVEL] ?? levels.info;

function write(level, message, meta) {
  if (levels[level] > active) return;
  const line = {
    ts: new Date().toISOString(),
    level,
    msg: message,
    ...(meta || {}),
  };
  const out = level === 'error' ? console.error : console.log;
  out(JSON.stringify(line));
}

export const logger = {
  error: (msg, meta) => write('error', msg, meta),
  warn: (msg, meta) => write('warn', msg, meta),
  info: (msg, meta) => write('info', msg, meta),
  debug: (msg, meta) => write('debug', msg, meta),
};