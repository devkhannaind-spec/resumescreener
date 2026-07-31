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

function extractPhone(text) {
  const phoneRegex = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/;
  const match = text.match(phoneRegex);
  return match ? match[0] : null;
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
