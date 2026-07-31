import { query, queryOne } from '../config/db.js';

export async function createUser({ name, email, passwordHash }) {
  const result = await query(
    'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
    [name, email, passwordHash],
  );
  return { id: result.insertId, name, email };
}

export function findUserByEmail(email) {
  return queryOne('SELECT * FROM users WHERE email = ?', [email]);
}

export function findUserById(id) {
  return queryOne(
    'SELECT id, name, email, created_at FROM users WHERE id = ?',
    [id],
  );
}