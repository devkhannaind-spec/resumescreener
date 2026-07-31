import { query, queryOne } from '../config/db.js';

export async function createJob({ userId, title, description, requirements, minExperience, blindMode, promptVersion }) {
  const result = await query(
    `INSERT INTO jobs (user_id, title, description, requirements, min_experience, blind_mode, prompt_version)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      title,
      description,
      JSON.stringify(requirements || []),
      minExperience || 0,
      Boolean(blindMode),
      promptVersion || 'v1',
    ],
  );
  return getJobById(result.insertId);
}

// userId is optional: the worker looks jobs up by id alone, while the API
// always scopes by the owning user so one account can't read another's job.
export async function getJobById(id, userId = null) {
  const row = userId
    ? await queryOne('SELECT * FROM jobs WHERE id = ? AND user_id = ?', [id, userId])
    : await queryOne('SELECT * FROM jobs WHERE id = ?', [id]);
  if (row) row.requirements = parseJson(row.requirements);
  return row;
}

export async function getJobsByUser(userId) {
  const rows = await query(
    `SELECT j.*, COUNT(b.id) AS batch_count
     FROM jobs j
     LEFT JOIN batches b ON b.job_id = j.id
     WHERE j.user_id = ?
     GROUP BY j.id
     ORDER BY j.created_at DESC`,
    [userId],
  );
  return rows.map((row) => ({ ...row, requirements: parseJson(row.requirements) }));
}

export async function updateJob(id, userId, data) {
  const fields = [];
  const values = [];

  if (data.title !== undefined) { fields.push('title = ?'); values.push(data.title); }
  if (data.description !== undefined) { fields.push('description = ?'); values.push(data.description); }
  if (data.requirements !== undefined) { fields.push('requirements = ?'); values.push(JSON.stringify(data.requirements)); }
  if (data.minExperience !== undefined) { fields.push('min_experience = ?'); values.push(data.minExperience); }
  if (data.blindMode !== undefined) { fields.push('blind_mode = ?'); values.push(Boolean(data.blindMode)); }
  if (data.promptVersion !== undefined) { fields.push('prompt_version = ?'); values.push(data.promptVersion); }

  if (!fields.length) return getJobById(id, userId);

  values.push(id, userId);
  await query(`UPDATE jobs SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`, values);
  return getJobById(id, userId);
}

export async function deleteJob(id, userId) {
  const result = await query('DELETE FROM jobs WHERE id = ? AND user_id = ?', [id, userId]);
  return result.affectedRows > 0;
}

function parseJson(value) {
  if (typeof value !== 'string') return value || [];
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}
