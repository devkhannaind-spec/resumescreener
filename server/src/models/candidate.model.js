import { query, queryOne } from '../config/db.js';

// Single multi-row INSERT instead of one round trip per file. Returns rows
// with ids attached, relying on MySQL handing out contiguous auto_increment
// values within one INSERT statement (true under default innodb settings).
function truncate(val, maxLen) {
  if (val == null) return null;
  const s = String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export async function createCandidatesBulk(rows) {
  if (!rows.length) return [];
  const placeholders = rows.map(() => '(?, ?, ?, ?)').join(', ');
  const values = rows.flatMap((r) => [
    r.batchId,
    truncate(r.originalFilename, 255),
    truncate(r.mimeType, 100),
    r.sizeBytes,
  ]);

  const result = await query(
    `INSERT INTO candidates (batch_id, original_filename, mime_type, size_bytes) VALUES ${placeholders}`,
    values,
  );

  return rows.map((r, i) => ({ id: result.insertId + i, ...r }));
}

export function getCandidateById(id) {
  return queryOne('SELECT * FROM candidates WHERE id = ?', [id]);
}

// Ownership check joined through batches -> jobs, used by the detail and
// rescreen endpoints so one user can't act on another user's candidate.
export function getCandidateForUser(id, userId) {
  return queryOne(
    `SELECT c.* FROM candidates c
     JOIN batches b ON b.id = c.batch_id
     JOIN jobs j ON j.id = b.job_id
     WHERE c.id = ? AND j.user_id = ?`,
    [id, userId],
  );
}

export function getCandidatesByBatch(batchId) {
  return query(
    `SELECT id, batch_id, original_filename, file_url, parsed_name, parsed_email, parsed_phone, status, error_message, created_at
     FROM candidates
     WHERE batch_id = ?
     ORDER BY id`,
    [batchId],
  );
}

export function updateCandidateStatus(id, status, errorMessage = null) {
  return query(
    'UPDATE candidates SET status = ?, error_message = ? WHERE id = ?',
    [status, truncate(errorMessage, 500), id],
  );
}

export function updateCandidateStorage(id, { fileUrl, filePublicId }) {
  return query(
    'UPDATE candidates SET file_url = ?, file_public_id = ? WHERE id = ?',
    [truncate(fileUrl, 500), truncate(filePublicId, 255), id],
  );
}

export function updateCandidateParsed({ id, extractedText, parsedName, parsedEmail, parsedPhone, contentHash }) {
  return query(
    `UPDATE candidates
     SET extracted_text = ?, parsed_name = ?, parsed_email = ?, parsed_phone = ?, content_hash = ?
     WHERE id = ?`,
    [
      extractedText,
      truncate(parsedName, 160),
      truncate(parsedEmail, 255),
      truncate(parsedPhone, 40),
      contentHash,
      id,
    ],
  );
}
