import crypto from 'node:crypto';

export function sha256(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

// Screenings are cached on this hash. Prompt version is part of the input so
// changing the prompt invalidates every cached score instead of silently
// mixing results from two different scoring rubrics.
export function contentHash({ text, jobId, promptVersion }) {
  const normalized = text.replace(/\s+/g, ' ').trim().toLowerCase();
  return sha256(`${jobId}|${promptVersion}|${normalized}`);
}