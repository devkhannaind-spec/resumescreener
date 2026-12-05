/**
 * End-to-end database check against whatever DB_* values are in the
 * environment (server/.env is loaded automatically).
 *
 * Proves, in order: the server answers, TLS negotiation picks a working mode,
 * all six tables can be created, and a real row can be written and read back
 * through the app's own model layer. Run this before pasting credentials into
 * Render, so a bad database is caught in 10 seconds instead of a deploy cycle.
 *
 *   cd server && node scripts/verify-db.mjs
 */
import 'dotenv/config';

const steps = [];
const record = (name, ok, detail) => {
  steps.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
};

console.log(`Target: ${process.env.DB_HOST}:${process.env.DB_PORT || 3306} db=${process.env.DB_NAME} user=${process.env.DB_USER}\n`);

let db;
try {
  db = await import('../src/config/db.js');
} catch (err) {
  console.error('Could not load the DB module:', err.message);
  process.exit(1);
}

try {
  await db.verifyConnection();
  record('connect + ping', true, `TLS ${db.sslMode()}`);
} catch (err) {
  record('connect + ping', false, err.code || err.message);
  console.log('\nThe database is not reachable. Nothing else can run.');
  process.exit(1);
}

try {
  await db.ensureSchema();
  record('create all tables', true);
} catch (err) {
  record('create all tables', false, `${err.code || ''} ${err.message}`);
  console.log('\nThe account can connect but cannot create tables.');
  process.exit(1);
}

try {
  const rows = await db.query(
    `SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ?`,
    [process.env.DB_NAME],
  );
  const found = rows.map((r) => r.t || r.T).sort();
  const expected = ['attempts', 'batches', 'candidates', 'jobs', 'screenings', 'users'];
  const missing = expected.filter((t) => !found.includes(t));
  record('all 6 tables present', missing.length === 0, missing.length ? `missing: ${missing}` : found.join(', '));
} catch (err) {
  record('all 6 tables present', false, err.message);
}

// Exercise the real model layer, not a hand-written query.
const email = `verify-${Date.now()}@example.invalid`;
try {
  const { createUser, findUserByEmail } = await import('../src/models/user.model.js');
  const created = await createUser({ name: 'Verify Probe', email, passwordHash: 'x'.repeat(60) });
  const read = await findUserByEmail(email);
  const ok = read && read.email === email && read.id === created.id;
  record('write + read a user row', Boolean(ok), ok ? `id=${created.id}` : 'row did not round-trip');
  await db.query('DELETE FROM users WHERE email = ?', [email]);
  record('cleanup probe row', true);
} catch (err) {
  record('write + read a user row', false, `${err.code || ''} ${err.message}`);
}

const failed = steps.filter((s) => !s.ok);
console.log(`\n${failed.length ? `${failed.length} CHECK(S) FAILED` : 'ALL CHECKS PASSED - this database is ready. Paste these values into Render.'}`);
process.exit(failed.length ? 1 : 0);
