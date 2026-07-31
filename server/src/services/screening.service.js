import { contentHash } from '../utils/hash.js';
import { getCachedScreening, createScreening } from '../models/screening.model.js';
import { evaluateResume } from './groq.service.js';
import { logger } from '../utils/logger.js';

export async function processScreeningForCandidate({ candidate, job, resumeText }) {
  const hash = contentHash({
    text: resumeText,
    jobId: job.id,
    promptVersion: job.prompt_version || 'v1',
  });

  const cached = await getCachedScreening(hash, job.id, job.prompt_version || 'v1');
  if (cached) {
    logger.info(`Screening cache hit for candidate #${candidate.id}`, { hash });
    return await createScreening({
      candidateId: candidate.id,
      jobId: job.id,
      contentHash: hash,
      overallScore: cached.overall_score,
      skillsScore: cached.skills_score,
      experienceScore: cached.experience_score,
      educationScore: cached.education_score,
      summary: cached.summary,
      matched: cached.matched,
      missing: cached.missing,
      redFlags: cached.red_flags,
      model: cached.model,
      promptVersion: cached.prompt_version,
      tokensUsed: 0,
      latencyMs: 0,
    });
  }

  const evaluation = await evaluateResume({
    resumeText,
    jobTitle: job.title,
    jobDescription: job.description,
    requirements: job.requirements,
    minExperience: job.min_experience,
    blindMode: Boolean(job.blind_mode),
  });

  const { verified, droppedCount } = verifyEvidence(evaluation.matched, resumeText);
  if (droppedCount > 0) {
    logger.warn(`Dropped ${droppedCount} unverifiable claim(s) for candidate #${candidate.id}`);
  }

  return await createScreening({
    candidateId: candidate.id,
    jobId: job.id,
    contentHash: hash,
    overallScore: evaluation.overall_score,
    skillsScore: evaluation.skills_score,
    experienceScore: evaluation.experience_score,
    educationScore: evaluation.education_score,
    summary: evaluation.summary,
    matched: verified,
    missing: evaluation.missing,
    redFlags: evaluation.red_flags,
    model: evaluation.model,
    promptVersion: job.prompt_version || 'v1',
    tokensUsed: evaluation.tokens_used,
    latencyMs: evaluation.latency_ms,
  });
}

// Hallucination check: a "matched" claim only survives if its evidence quote
// actually appears in the extracted resume text. Whitespace is normalized
// since PDF extraction can collapse or insert line breaks mid-sentence.
function verifyEvidence(matched, resumeText) {
  const normalizedResume = normalize(resumeText);
  let droppedCount = 0;

  const verified = (matched || []).filter((claim) => {
    const found = normalizedResume.includes(normalize(claim.evidence));
    if (!found) droppedCount++;
    return found;
  });

  return { verified, droppedCount };
}

function normalize(text) {
  return String(text).replace(/\s+/g, ' ').trim().toLowerCase();
}
