import mysql from 'mysql2/promise';
import { env } from './env.js';
import { logger } from '../utils/logger.js';
import { formatError } from '../utils/formatError.js';

const isLocalHost = ['localhost', '127.0.0.1', '::1', 'mysql'].includes(env.db.host);

// DB_SSL forces a mode and disables negotiation; unset means "figure it out".
const forcedSsl =
  process.env.DB_SSL === 'true' ? true :
  process.env.DB_SSL === 'false' ? false :
  null;

// Remote hosts are tried with TLS first, local ones without.
const preferSsl = forcedSsl !== null ? forcedSsl : !isLocalHost;

const BASE_OPTIONS = {
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.database,
  waitForConnections: true,
  // Free managed MySQL plans cap concurrent connections well below the
  // mysql2 default of 10, and exhausting them surfaces as
  // ER_CON_COUNT_ERROR / ER_USER_LIMIT_REACHED.
  connectionLimit: Number(process.env.DB_POOL_LIMIT) || 5,
  queueLimit: 0,
  // Fail fast instead of hanging a request for mysql2's default 10s whenever
  // the remote database is unreachable.
  connectTimeout: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 8000,
  enableKeepAlive: true,
  dateStrings: true,
};

function buildPool(useTls) {
  const p = mysql.createPool({
    ...BASE_OPTIONS,
    ...(useTls ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  // A managed database dropping an idle pooled connection emits 'error' on
  // the pool. With no listener, Node turns that into an uncaughtException and
  // the whole API process dies. Log it and let the pool replace the connection.
  p.on('error', (err) => {
    logger.error('MySQL pool error (connection will be recycled)', {
      code: err?.code || null,
      error: formatError(err),
    });
  });
  return p;
}

let activePool = null;
let activeSsl = null;
let negotiation = null;

/**
 * A MySQL server that does not support TLS answers a TLS handshake by simply
 * closing the socket, which mysql2 surfaces as PROTOCOL_CONNECTION_LOST - the
 * exact error this deployment hit. The inverse (a server that requires TLS,
 * reached without it) fails just as opaquely. Rather than hard-coding a guess
 * from the hostname, try the preferred mode and fall back to the other one
 * once, then remember whichever worked.
 *
 * Set DB_SSL=true or DB_SSL=false to pin a mode and skip negotiation.
 */
async function negotiatePool() {
  const modes = forcedSsl !== null ? [forcedSsl] : [preferSsl, !preferSsl];
  const failures = [];

  for (const useTls of modes) {
    const candidate = buildPool(useTls);
    try {
      const conn = await candidate.getConnection();
      try {
        await conn.ping();
      } finally {
        conn.release();
      }
      activePool = candidate;
      activeSsl = useTls;
      logger.info(`MySQL connected with TLS ${useTls ? 'enabled' : 'disabled'}`);
      return activePool;
    } catch (err) {
      failures.push(`tls=${useTls}: ${err.code || formatError(err)}`);
      await candidate.end().catch(() => {});
    }
  }

  const err = new Error(`Could not connect to MySQL (${failures.join('; ')})`);
  // Preserve the first failure's code so the error middleware and /health can
  // still classify this as a database problem.
  err.code = failures.length && /: ([A-Z_]+)$/.test(failures[0])
    ? failures[0].match(/: ([A-Z_]+)$/)[1]
    : 'ECONNREFUSED';
  throw err;
}

export async function getPool() {
  if (activePool) return activePool;
  if (!negotiation) {
    negotiation = negotiatePool().catch((err) => {
      negotiation = null;
      throw err;
    });
  }
  return negotiation;
}

/** Which TLS mode actually worked, for /health. */
export function sslMode() {
  if (activeSsl === null) return 'unknown';
  return activeSsl ? 'on' : 'off';
}

export async function query(sql, params = []) {
  if (!schemaEnsured) await ensureSchema();
  const activeDb = await getPool();
  const [rows] = await activeDb.execute(sql, params);
  return rows;
}

export async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

export async function withTransaction(fn) {
  if (!schemaEnsured) await ensureSchema();
  const activeDb = await getPool();
  const conn = await activeDb.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function verifyConnection() {
  const activeDb = await getPool();
  const conn = await activeDb.getConnection();
  try {
    await conn.ping();
  } finally {
    conn.release();
  }
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name          VARCHAR(120)  NOT NULL,
    email         VARCHAR(255)  NOT NULL UNIQUE,
    password_hash VARCHAR(255)  NOT NULL,
    created_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`,

  `CREATE TABLE IF NOT EXISTS jobs (
    id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id        INT UNSIGNED NOT NULL,
    title          VARCHAR(200) NOT NULL,
    description    TEXT         NOT NULL,
    requirements   JSON         NOT NULL,
    min_experience TINYINT UNSIGNED NOT NULL DEFAULT 0,
    blind_mode     BOOLEAN      NOT NULL DEFAULT FALSE,
    prompt_version VARCHAR(20)  NOT NULL DEFAULT 'v1',
    status         ENUM('open','closed') NOT NULL DEFAULT 'open',
    created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_jobs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_jobs_user (user_id, created_at DESC)
  ) ENGINE=InnoDB`,

  `CREATE TABLE IF NOT EXISTS batches (
    id              CHAR(36) PRIMARY KEY,
    job_id          INT UNSIGNED NOT NULL,
    status          ENUM('queued','processing','completed','failed') NOT NULL DEFAULT 'queued',
    total_count     SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    processed_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    failed_count    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at    TIMESTAMP NULL DEFAULT NULL,
    CONSTRAINT fk_batches_job FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
    INDEX idx_batches_job (job_id, created_at DESC)
  ) ENGINE=InnoDB`,

  `CREATE TABLE IF NOT EXISTS candidates (
    id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    batch_id          CHAR(36)     NOT NULL,
    original_filename VARCHAR(255) NOT NULL,
    file_url          VARCHAR(500) NULL,
    file_public_id    VARCHAR(255) NULL,
    mime_type         VARCHAR(100) NOT NULL,
    size_bytes        INT UNSIGNED NOT NULL,
    extracted_text    MEDIUMTEXT   NULL,
    parsed_name       VARCHAR(160) NULL,
    parsed_email      VARCHAR(255) NULL,
    parsed_phone      VARCHAR(40)  NULL,
    content_hash      CHAR(64)     NULL,
    status            ENUM('pending','parsing','scoring','done','failed') NOT NULL DEFAULT 'pending',
    error_message     VARCHAR(500) NULL,
    created_at        TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_candidates_batch FOREIGN KEY (batch_id) REFERENCES batches(id) ON DELETE CASCADE,
    INDEX idx_candidates_batch (batch_id, status),
    INDEX idx_candidates_hash (content_hash)
  ) ENGINE=InnoDB`,

  `CREATE TABLE IF NOT EXISTS screenings (
    id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    candidate_id     INT UNSIGNED NOT NULL,
    job_id           INT UNSIGNED NOT NULL,
    content_hash     CHAR(64)     NOT NULL,
    overall_score    TINYINT UNSIGNED NOT NULL,
    skills_score     TINYINT UNSIGNED NOT NULL,
    experience_score TINYINT UNSIGNED NOT NULL,
    education_score  TINYINT UNSIGNED NOT NULL,
    summary          VARCHAR(1000) NOT NULL,
    matched          JSON         NOT NULL,
    missing          JSON         NOT NULL,
    red_flags        JSON         NOT NULL,
    model            VARCHAR(80)  NOT NULL,
    prompt_version   VARCHAR(20)  NOT NULL,
    tokens_used      INT UNSIGNED NOT NULL DEFAULT 0,
    latency_ms       INT UNSIGNED NOT NULL DEFAULT 0,
    created_at       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_screenings_candidate FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE CASCADE,
    CONSTRAINT fk_screenings_job FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
    UNIQUE KEY uq_screenings_candidate (candidate_id),
    INDEX idx_screenings_rank (job_id, overall_score DESC),
    INDEX idx_screenings_cache (content_hash, job_id, prompt_version)
  ) ENGINE=InnoDB`,

  `CREATE TABLE IF NOT EXISTS attempts (
    id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    candidate_id  INT UNSIGNED NOT NULL,
    attempt_no    TINYINT UNSIGNED NOT NULL,
    stage         VARCHAR(40)  NOT NULL,
    status        ENUM('success','failed') NOT NULL,
    error_message VARCHAR(500) NULL,
    duration_ms   INT UNSIGNED NOT NULL DEFAULT 0,
    created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_attempts_candidate FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE CASCADE,
    INDEX idx_attempts_candidate (candidate_id, attempt_no)
  ) ENGINE=InnoDB`,
];

let schemaEnsured = false;
let schemaPromise = null;

export async function ensureSchema() {
  if (schemaEnsured) return;
  if (!schemaPromise) {
    schemaPromise = (async () => {
      const activeDb = await getPool();
      const conn = await activeDb.getConnection();
      try {
        for (const stmt of SCHEMA_STATEMENTS) {
          await conn.query(stmt);
        }
        schemaEnsured = true;
      } finally {
        conn.release();
      }
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}
