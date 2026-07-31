import { query, queryOne, withTransaction } from '../config/db.js';

export async function createBatch({ id, jobId, totalCount }) {
  await query(
    'INSERT INTO batches (id, job_id, total_count) VALUES (?, ?, ?)',
    [id, jobId, totalCount],
  );
  return getBatchById(id);
}

export function getBatchById(id) {
  return queryOne('SELECT * FROM batches WHERE id = ?', [id]);
}

export function getBatchesByJob(jobId) {
  return query('SELECT * FROM batches WHERE job_id = ? ORDER BY created_at DESC', [jobId]);
}

// Ownership check joined through jobs, so batch ids can't be probed cross-account.
export function getBatchForUser(batchId, userId) {
  return queryOne(
    `SELECT b.* FROM batches b
     JOIN jobs j ON j.id = b.job_id
     WHERE b.id = ? AND j.user_id = ?`,
    [batchId, userId],
  );
}

// Runs in a transaction: the counter update and the status flip must agree,
// or the UI could show "processing" after processed_count already hit total.
export async function incrementBatchCounts(batchId, { processed = 0, failed = 0 }) {
  return withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE batches
       SET processed_count = processed_count + ?,
           failed_count = failed_count + ?,
           status = CASE WHEN status = 'queued' THEN 'processing' ELSE status END
       WHERE id = ?`,
      [processed, failed, batchId],
    );

    const [rows] = await conn.execute('SELECT * FROM batches WHERE id = ?', [batchId]);
    const batch = rows[0];

    if (batch && batch.processed_count + batch.failed_count >= batch.total_count && batch.status !== 'completed') {
      await conn.execute(
        `UPDATE batches SET status = 'completed', completed_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [batchId],
      );
      batch.status = 'completed';
    }

    return batch;
  });
}
