import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createLocalAdapter } from '../services/files.js';

test('the local adapter streams the upload to disk and reports its size', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sprintflow-storage-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const storage = createLocalAdapter({ root });

  const stored = await storage.put({
    key: 'files/example/plan.txt',
    body: Readable.from([Buffer.from('hello '), Buffer.from('world')]),
  });

  assert.equal(stored.size, 11);
  assert.equal(await readFile(join(root, 'files/example/plan.txt'), 'utf8'), 'hello world');
  assert.equal(await storage.exists({ key: 'files/example/plan.txt' }), true);
});

test('the local adapter never overwrites an existing object', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sprintflow-storage-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const storage = createLocalAdapter({ root });

  await storage.put({ key: 'files/example/plan.txt', body: Readable.from([Buffer.from('first')]) });
  await assert.rejects(
    storage.put({ key: 'files/example/plan.txt', body: Readable.from([Buffer.from('second')]) }),
    { code: 'EEXIST' },
  );
  assert.equal(await readFile(join(root, 'files/example/plan.txt'), 'utf8'), 'first');
});

test('the local adapter refuses a key outside of the storage root', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sprintflow-storage-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const storage = createLocalAdapter({ root });

  await assert.rejects(
    storage.put({ key: '../escape.txt', body: Readable.from([Buffer.from('nope')]) }),
    /Invalid storage key/,
  );
});
