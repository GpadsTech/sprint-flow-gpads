import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { registerStaticFrontend } from '../services/static.js';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'sprintflow-static-'));
  await mkdir(join(root, 'assets'), { recursive: true });
  await writeFile(join(root, 'index.html'), '<!doctype html><title>SprintFlow</title>');
  await writeFile(join(root, 'assets', 'app.js'), 'export default 1;');
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('static frontend serves hashed assets and SPA routes without masking API 404s', async (t) => {
  const root = await fixture(t);
  const app = Fastify({ logger: false });
  t.after(() => app.close());
  await registerStaticFrontend(app, { root });

  const asset = await app.inject({ method: 'GET', url: '/assets/app.js' });
  assert.equal(asset.statusCode, 200);
  assert.match(asset.headers['cache-control'], /immutable/);

  const spa = await app.inject({
    method: 'GET',
    url: '/projects/project-1',
    headers: { accept: 'text/html' },
  });
  assert.equal(spa.statusCode, 200);
  assert.match(spa.body, /SprintFlow/);
  assert.equal(spa.headers['cache-control'], 'no-store');

  const missingApi = await app.inject({
    method: 'GET',
    url: '/api/not-a-route',
    headers: { accept: 'text/html' },
  });
  assert.equal(missingApi.statusCode, 404);
  assert.notEqual(missingApi.headers['content-type']?.includes('text/html'), true);
});
