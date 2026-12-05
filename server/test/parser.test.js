import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDocumentText } from '../src/services/parser.service.js';

// An unknown mime falls through to the plain-text branch, which lets us
// exercise the contact extractors without building a document each time.
const parse = (text) => parseDocumentText(Buffer.from(text, 'utf8'), 'text/plain', 'resume.txt');

const PHONE_FORMATS = [
  ['Indian, +91 with 5-5 split', '+91 98765 43210'],
  ['Indian, 10 digits unspaced', '9876543210'],
  ['Indian, +91 unspaced',       '+919876543210'],
  ['US, parenthesised',          '(415) 555-2671'],
  ['US, dotted',                 '415.555.2671'],
  ['US, +1 prefixed',            '+1 415-555-2671'],
  ['UK, +44',                    '+44 20 7946 0958'],
];

for (const [label, phone] of PHONE_FORMATS) {
  test(`extracts a phone number: ${label}`, async () => {
    const r = await parse(`Asha Rao\nasha@example.com | ${phone} | Pune\nSKILLS\nNode.js`);
    assert.ok(r.parsedPhone, `no phone found in "${phone}"`);
    const got = r.parsedPhone.replace(/\D/g, '');
    const want = phone.replace(/\D/g, '');
    assert.equal(got, want, `expected digits ${want}, got ${got} (raw "${r.parsedPhone}")`);
  });
}

test('does not mistake a year range for a phone number', async () => {
  const r = await parse('Rahul Nair\nrahul@example.com\nEXPERIENCE\nEngineer, Acme (2022-2026)\n');
  assert.equal(r.parsedPhone, null, `matched "${r.parsedPhone}" as a phone number`);
});

test('still extracts name and email alongside the phone', async () => {
  const r = await parse('Priya Sharma\npriya.sharma@example.com | +91 98765 43210\nSKILLS\nMySQL');
  assert.equal(r.parsedName, 'Priya Sharma');
  assert.equal(r.parsedEmail, 'priya.sharma@example.com');
});
