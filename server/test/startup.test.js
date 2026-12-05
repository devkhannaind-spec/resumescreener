import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { once } from 'node:events';

// Render's free tier hibernates idle services. On the next request Render wakes
// the container and waits for it to bind $PORT; if binding takes too long the
// request fails with `x-render-routing: hibernate-wake-error` (HTTP 503) and
// the whole API looks dead. So binding the port must NEVER wait on a remote
// dependency - the DB and Redis can be slow, unreachable, or hibernating too.
const BIND_BUDGET_MS = 3000;

// A routable-but-blackholed address: TCP connects hang until they time out,
// which is exactly how an unreachable/overloaded managed MySQL behaves.
const UNREACHABLE = '10.255.255.1';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function waitForBind(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const attempt = () => {
      if (Date.now() > deadline) return resolve(false);
      const sock = net.connect(port, '127.0.0.1');
      sock.on('connect', () => { sock.destroy(); resolve(true); });
      sock.on('error', () => { sock.destroy(); setTimeout(attempt, 50); });
    };
    attempt();
  });
}

async function bootServer({ dbHost }) {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: new URL('..', import.meta.url),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      DB_HOST: dbHost,
      DB_PORT: '3306',
      DB_USER: 'u',
      DB_PASSWORD: 'p',
      DB_NAME: 'd',
      REDIS_URL: `redis://${UNREACHABLE}:6379`,
      JWT_SECRET: 'test-secret',
      CLOUDINARY_CLOUD_NAME: 'c',
      CLOUDINARY_API_KEY: 'k',
      CLOUDINARY_API_SECRET: 's',
      GROQ_API_KEY: 'x',
      LOG_LEVEL: 'error',
    },
    stdio: 'ignore',
  });
  return { port, child };
}

test('binds the HTTP port promptly even when MySQL and Redis are unreachable', async () => {
  const started = Date.now();
  const { port, child } = await bootServer({ dbHost: UNREACHABLE });
  try {
    const bound = await waitForBind(port, 60_000);
    const elapsed = Date.now() - started;
    assert.ok(bound, 'server never bound its port');
    assert.ok(
      elapsed < BIND_BUDGET_MS,
      `port bind took ${elapsed}ms, over the ${BIND_BUDGET_MS}ms budget; Render will report hibernate-wake-error`,
    );
  } finally {
    child.kill();
    await once(child, 'exit').catch(() => {});
  }
});

test('serves /health while the database is unreachable, reporting db as errored', async () => {
  const { port, child } = await bootServer({ dbHost: UNREACHABLE });
  try {
    assert.ok(await waitForBind(port, 60_000), 'server never bound its port');
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    const body = await res.json();
    assert.equal(res.status, 200, 'health must stay 200 so Render keeps the instance');
    assert.equal(body.status, 'ok');
    assert.equal(body.db, 'error', 'health must report the database as errored');
    assert.ok(body.dbCode, 'health must expose a diagnosable db error code');
  } finally {
    child.kill();
    await once(child, 'exit').catch(() => {});
  }
});

test('reports a diagnosable DB failure on /auth/register instead of a masked 500', async () => {
  const { port, child } = await bootServer({ dbHost: UNREACHABLE });
  try {
    assert.ok(await waitForBind(port, 60_000), 'server never bound its port');

    const res = await fetch(`http://127.0.0.1:${port}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test User',
        email: 'startup-probe@example.com',
        password: 'Passw0rd!23',
      }),
    });
    const body = await res.json();

    // The deployed API answered this exact call with a bare
    // 500 {"message":"Internal server error"}, which hid the real cause.
    assert.notEqual(res.status, 500, `still masking the cause: ${JSON.stringify(body)}`);
    assert.equal(res.status, 503, `expected 503 for a DB outage, got ${res.status}`);
    assert.ok(
      body.details?.dbCode,
      `response must carry the underlying DB error code, got ${JSON.stringify(body)}`,
    );

    // The process must survive a failed request - previously a request error
    // killed it and the next call returned 502, then 503.
    const after = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(after.status, 200, 'server died after a failing request');
  } finally {
    child.kill();
    await once(child, 'exit').catch(() => {});
  }
});
