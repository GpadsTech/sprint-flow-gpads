import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rootDir = resolve(import.meta.dirname, '..', '..');
const vercelConfig = JSON.parse(readFileSync(resolve(rootDir, 'vercel.json'), 'utf8'));
const entrypointSource = readFileSync(resolve(rootDir, 'server.js'), 'utf8');

test('the Vercel configuration pins the Fastify framework preset', () => {
  // The project also looks like a Vite app, so the preset must be explicit.
  // Without it Vercel could pick Vite and never build the API function.
  assert.equal(vercelConfig.framework, 'fastify');
});

test('the Vercel configuration serves the SPA from the function bundle', () => {
  assert.equal(vercelConfig.outputDirectory, null);
  assert.equal(vercelConfig.buildCommand, 'npm run build');
  const functionConfig = vercelConfig.functions?.['server.js'];
  assert.ok(functionConfig, 'the server.js function must be configured');
  assert.ok(
    functionConfig.includeFiles.includes('dist/**'),
    'the built SPA must be shipped inside the function bundle',
  );
});

test('the Vercel entrypoint imports fastify directly', () => {
  // The Vercel Fastify builder only accepts an entrypoint whose own source
  // imports fastify; otherwise the build fails with "No entrypoint found".
  assert.match(entrypointSource, /from\s+['"]fastify['"]/);
  assert.match(entrypointSource, /buildApp\(\{\s*fastifyFactory:\s*Fastify\s*\}\)/);
});

test('the Vercel entrypoint listens on the platform port', () => {
  assert.match(entrypointSource, /process\.env\.PORT\s*\|\|=/);
  assert.match(entrypointSource, /app\.listen\(/);
});
