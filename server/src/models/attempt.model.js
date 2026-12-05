import { query } from '../config/db.js';

function truncate(val, maxLen) {
  if (val == null) return null;
  const s = String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export async function createAttempt({ candidateId, attemptNo, stage, status, errorMessage = null, durationMs = 0 }) {
  const sql = `
    INSERT INTO attempts (candidate_id, attempt_no, stage, status, error_message, duration_ms)
    VALUES (?, ?, ?, ?, ?, ?)
  `;
  await query(sql, [
    candidateId,
    attemptNo,
    truncate(stage, 40),
    status,
    truncate(errorMessage, 500),
    durationMs,
  ]);
}

export async function getAttemptsByCandidate(candidateId) {
  const sql = 'SELECT * FROM attempts WHERE candidate_id = ? ORDER BY attempt_no ASC';
  return query(sql, [candidateId]);
}
