import { query } from '../config/db.js';

export async function createAttempt({ candidateId, attemptNo, stage, status, errorMessage = null, durationMs = 0 }) {
  const sql = `
    INSERT INTO attempts (candidate_id, attempt_no, stage, status, error_message, duration_ms)
    VALUES (?, ?, ?, ?, ?, ?)
  `;
  await query(sql, [candidateId, attemptNo, stage, status, errorMessage, durationMs]);
}

export async function getAttemptsByCandidate(candidateId) {
  const sql = 'SELECT * FROM attempts WHERE candidate_id = ? ORDER BY attempt_no ASC';
  return query(sql, [candidateId]);
}
