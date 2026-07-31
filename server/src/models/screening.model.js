import { query, queryOne } from '../config/db.js';

export async function createScreening({
  candidateId,
  jobId,
  contentHash,
  overallScore,
  skillsScore,
  experienceScore,
  educationScore,
  summary,
  matched,
  missing,
  redFlags,
  model,
  promptVersion,
  tokensUsed = 0,
  latencyMs = 0,
}) {
  const sql = `
    INSERT INTO screenings (
      candidate_id, job_id, content_hash, overall_score, skills_score, experience_score, education_score,
      summary, matched, missing, red_flags, model, prompt_version, tokens_used, latency_ms
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      overall_score = VALUES(overall_score),
      skills_score = VALUES(skills_score),
      experience_score = VALUES(experience_score),
      education_score = VALUES(education_score),
      summary = VALUES(summary),
      matched = VALUES(matched),
      missing = VALUES(missing),
      red_flags = VALUES(red_flags),
      model = VALUES(model),
      prompt_version = VALUES(prompt_version),
      tokens_used = VALUES(tokens_used),
      latency_ms = VALUES(latency_ms)
  `;

  const matchedJson = JSON.stringify(matched || []);
  const missingJson = JSON.stringify(missing || []);
  const redFlagsJson = JSON.stringify(redFlags || []);

  await query(sql, [
    candidateId,
    jobId,
    contentHash,
    overallScore,
    skillsScore,
    experienceScore,
    educationScore,
    summary,
    matchedJson,
    missingJson,
    redFlagsJson,
    model,
    promptVersion,
    tokensUsed,
    latencyMs,
  ]);

  return getScreeningByCandidate(candidateId);
}

export async function getScreeningByCandidate(candidateId) {
  const sql = 'SELECT * FROM screenings WHERE candidate_id = ?';
  const row = await queryOne(sql, [candidateId]);
  if (row) {
    row.matched = typeof row.matched === 'string' ? JSON.parse(row.matched) : row.matched;
    row.missing = typeof row.missing === 'string' ? JSON.parse(row.missing) : row.missing;
    row.red_flags = typeof row.red_flags === 'string' ? JSON.parse(row.red_flags) : row.red_flags;
  }
  return row;
}

export async function getCachedScreening(contentHash, jobId, promptVersion) {
  const sql = `
    SELECT * FROM screenings
    WHERE content_hash = ? AND job_id = ? AND prompt_version = ?
    LIMIT 1
  `;
  const row = await queryOne(sql, [contentHash, jobId, promptVersion]);
  if (row) {
    row.matched = typeof row.matched === 'string' ? JSON.parse(row.matched) : row.matched;
    row.missing = typeof row.missing === 'string' ? JSON.parse(row.missing) : row.missing;
    row.red_flags = typeof row.red_flags === 'string' ? JSON.parse(row.red_flags) : row.red_flags;
  }
  return row;
}

export async function getRankedCandidatesForJob(jobId, { limit = 50, offset = 0 } = {}) {
  // mysql2's prepared-statement execute() can't bind LIMIT/OFFSET placeholders
  // reliably ("Incorrect arguments to mysqld_stmt_execute"), so these are
  // inlined here - safe since callers only ever pass Number(...)-coerced values.
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500);
  const safeOffset = Math.max(parseInt(offset, 10) || 0, 0);

  const sql = `
    SELECT
      c.id AS candidate_id,
      c.batch_id,
      c.original_filename,
      c.file_url,
      c.parsed_name,
      c.parsed_email,
      c.parsed_phone,
      c.status AS candidate_status,
      s.overall_score,
      s.skills_score,
      s.experience_score,
      s.education_score,
      s.summary,
      s.matched,
      s.missing,
      s.red_flags,
      s.model,
      s.created_at AS screened_at
    FROM candidates c
    JOIN batches b ON c.batch_id = b.id
    LEFT JOIN screenings s ON c.id = s.candidate_id
    WHERE b.job_id = ?
    ORDER BY s.overall_score DESC, c.id ASC
    LIMIT ${safeLimit} OFFSET ${safeOffset}
  `;
  const rows = await query(sql, [jobId]);
  return rows.map((row) => ({
    ...row,
    matched: typeof row.matched === 'string' ? JSON.parse(row.matched) : row.matched || [],
    missing: typeof row.missing === 'string' ? JSON.parse(row.missing) : row.missing || [],
    red_flags: typeof row.red_flags === 'string' ? JSON.parse(row.red_flags) : row.red_flags || [],
  }));
}
