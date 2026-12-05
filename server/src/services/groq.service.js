import { Groq } from 'groq-sdk';
import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { ApiError } from '../utils/ApiError.js';

const groq = env.groq.apiKey ? new Groq({ apiKey: env.groq.apiKey }) : null;

const score = z.number().int().min(0).max(100);

// Every matched requirement must carry a verbatim resume quote. This is what
// lets the caller check the quote actually appears in the source text and
// drop the claim if the model invented it - see screening.service.js.
const evaluationSchema = z.object({
  overall_score: score,
  skills_score: score,
  experience_score: score,
  education_score: score,
  summary: z.string().min(1).max(950),
  matched: z.array(z.object({
    requirement: z.string().min(1),
    evidence: z.string().min(1),
  })),
  missing: z.array(z.string()),
  red_flags: z.array(z.string()),
});

function buildPrompt({ resumeText, jobTitle, jobDescription, requirements, minExperience, blindMode }) {
  return `
You are an expert AI resume reviewer. Evaluate the candidate's resume text for the specified job posting.

JOB TITLE: ${jobTitle}
JOB DESCRIPTION: ${jobDescription}
MINIMUM EXPERIENCE REQUIRED (YEARS): ${minExperience}
REQUIREMENTS LIST: ${JSON.stringify(requirements || [])}

BLIND MODE EVALUATION: ${blindMode ? 'Enabled (Do not factor in candidate name, gender, or age)' : 'Disabled'}

RESUME TEXT:
${resumeText.slice(0, 8000)}

Output strictly valid JSON matching this exact schema:
{
  "overall_score": (integer 0-100),
  "skills_score": (integer 0-100),
  "experience_score": (integer 0-100),
  "education_score": (integer 0-100),
  "summary": "(string max 500 chars summarizing candidate match)",
  "matched": [
    { "requirement": "(the requirement being matched)", "evidence": "(a VERBATIM quote copied exactly from the resume text above that proves this match - do not paraphrase)" }
  ],
  "missing": ["list of missing skills or requirements, as plain strings"],
  "red_flags": ["list of red flags or concerns, if any, as plain strings"]
}

Every "evidence" string must be copied character-for-character from the resume text. Never invent or paraphrase a quote.
`;
}

// Chat models confirmed available on this Groq account. GROQ_MODEL is tried
// first; anything 404ing falls through to these in order. Keep this list in
// sync with `GET https://api.groq.com/openai/v1/models` - a model that was
// retired by Groq (llama-3.3-70b-versatile, for one) costs a wasted round
// trip on every single screening before the fallback rescues it.
const FALLBACK_MODELS = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
];

async function createCompletionWithFallback(messages) {
  const candidates = [env.groq.model, ...FALLBACK_MODELS.filter((m) => m !== env.groq.model)];
  let lastErr;

  for (const model of candidates) {
    try {
      const response = await groq.chat.completions.create({
        model,
        messages,
        temperature: 0,
        response_format: { type: 'json_object' },
      });
      return { response, model };
    } catch (err) {
      lastErr = err;
      if (err.status === 429) {
        logger.warn('Groq rate limit hit', { retryAfter: err.headers?.['retry-after'] });
      }
      const isModelNotFound = err.status === 404 || String(err.message).includes('model_not_found');
      if (isModelNotFound) {
        logger.warn(`Groq model "${model}" unavailable, trying fallback model`);
        continue;
      }
      throw ApiError.badRequest(`AI screening failed: ${err.message}`);
    }
  }

  throw ApiError.badRequest(`AI screening failed: ${lastErr?.message || 'No available Groq model'}`);
}

export async function evaluateResume(params) {
  if (!groq) {
    throw ApiError.badRequest('GROQ_API_KEY is not configured on the server');
  }
  const startTime = Date.now();
  const messages = [
    { role: 'system', content: 'You are a professional HR assistant. Always output JSON only, matching the schema exactly.' },
    { role: 'user', content: buildPrompt(params) },
  ];

  let lastError;
  let totalTokens = 0;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const { response, model: usedModel } = await createCompletionWithFallback(messages);

    totalTokens += response.usage?.total_tokens || 0;
    const content = response.choices[0]?.message?.content || '{}';

    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch (err) {
      lastError = `Response was not valid JSON: ${err.message}`;
      messages.push({ role: 'assistant', content });
      messages.push({ role: 'user', content: `That was not valid JSON (${lastError}). Return corrected JSON only, matching the schema exactly.` });
      continue;
    }

    const result = evaluationSchema.safeParse(parsed);
    if (result.success) {
      return {
        ...result.data,
        tokens_used: totalTokens,
        latency_ms: Date.now() - startTime,
        model: usedModel,
      };
    }

    lastError = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    logger.warn(`Groq output failed schema validation on attempt ${attempt}`, { error: lastError });
    messages.push({ role: 'assistant', content });
    messages.push({ role: 'user', content: `That JSON did not match the required schema (${lastError}). Return corrected JSON only, matching the schema exactly.` });
  }

  throw ApiError.badRequest(`AI screening produced invalid output after repair attempt: ${lastError}`);
}
