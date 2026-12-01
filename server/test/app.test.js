import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../app.js';
import { tooManyRequests } from '../lib/errors.js';

test('auth options expose a CSRF token without requiring a database session', async (t) => {
  const app = await buildApp({ logger: false });
  t.after(() => app.close());
  const response = await app.inject({ method: 'GET', url: '/api/auth/options' });
  assert.equal(response.statusCode, 200);
  const body = response.json();
  assert.equal(typeof body.csrfToken, 'string');
  assert.ok(response.headers['set-cookie']);
});

test('unknown routes use the consistent error envelope', async (t) => {
  const app = await buildApp({ logger: false });
  t.after(() => app.close());
  const response = await app.inject({ method: 'GET', url: '/does-not-exist' });
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.json(), { error: { message: 'Route not found', code: 'NOT_FOUND' } });
});

test('state-changing API requests require CSRF', async (t) => {
  const app = await buildApp({ logger: false });
  t.after(() => app.close());
  const response = await app.inject({ method: 'POST', url: '/api/entities/Task', payload: {} });
  assert.equal(response.statusCode, 403);
  assert.equal(response.json().error.code, 'CSRF_TOKEN_REQUIRED');
});

test('unexpected database errors use the safe error envelope without SQL or stack', async (t) => {
  const app = await buildApp({ logger: false });
  t.after(() => app.close());
  app.get('/__test/database-error', async () => {
    const error = new Error('SELECT secret FROM private_table');
    error.code = '42P01';
    throw error;
  });

  const response = await app.inject({ method: 'GET', url: '/__test/database-error' });
  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.json(), {
    error: { message: 'Internal server error', code: 'INTERNAL_ERROR' },
  });
  assert.equal(response.body.includes('SELECT secret'), false);
  assert.equal(response.json().error.stack, undefined);
});

test('rate limit errors keep the error envelope and return Retry-After', async (t) => {
  const app = await buildApp({ logger: false });
  t.after(() => app.close());
  app.get('/__test/rate-limit', async () => {
    throw tooManyRequests('Too many attempts. Try again later.', 'RATE_LIMITED', 42);
  });

  const response = await app.inject({ method: 'GET', url: '/__test/rate-limit' });
  assert.equal(response.statusCode, 429);
  assert.equal(response.headers['retry-after'], '42');
  assert.deepEqual(response.json(), {
    error: { message: 'Too many attempts. Try again later.', code: 'RATE_LIMITED' },
  });
});

test('login is CSRF exempt but still validates its body', async (t) => {
  const app = await buildApp({ logger: false });
  t.after(() => app.close());
  const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: {} });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, 'VALIDATION_ERROR');
});
