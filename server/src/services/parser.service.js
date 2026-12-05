import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';
import { logger } from '../utils/logger.js';

export async function parseDocumentText(buffer, mimeType, filename) {
  let extractedText = '';

  if (mimeType === 'application/pdf' || filename.endsWith('.pdf')) {
    const pdfData = await pdfParse(buffer);
    extractedText = pdfData.text || '';
  } else if (
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    filename.endsWith('.docx')
  ) {
    const docxResult = await mammoth.extractRawText({ buffer });
    extractedText = docxResult.value || '';
  } else {
    extractedText = buffer.toString('utf8');
  }

  const cleanText = extractedText.replace(/\r\n/g, '\n').trim();
  const parsedEmail = extractEmail(cleanText);
  const parsedPhone = extractPhone(cleanText);
  const parsedName = extractName(cleanText, filename);

  return {
    extractedText: cleanText,
    parsedName,
    parsedEmail,
    parsedPhone,
  };
}

function extractEmail(text) {
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
  const match = text.match(emailRegex);
  return match ? match[0] : null;
}

/**
 * The previous pattern hard-coded North American 3-3-4 grouping, so it missed
 * every number grouped differently - an Indian "+91 98765 43210" (5-5) and a
 * UK "+44 20 7946 0958" (2-4-4) both came back null. Instead of enumerating
 * national formats, collect each run of digits-and-separators and keep the
 * first whose digit count is a plausible phone length. E.164 allows at most
 * 15 digits, and 10 is the shortest we care about, which also keeps year
 * ranges like "2022-2026" (8 digits) from matching.
 */
function extractPhone(text) {
  const candidates = text.match(/\+?\d[\d\s().-]{7,}\d/g) || [];

  for (const candidate of candidates) {
    const digits = candidate.replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 15) {
      return candidate.trim();
    }
  }

  return null;
}

function extractName(text, filename) {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length > 0) {
    const firstLine = lines[0];
    if (firstLine.length < 50 && !firstLine.includes('@') && !/\d/.test(firstLine)) {
      return firstLine;
    }
  }

  const baseName = filename.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
  return baseName || null;
}
