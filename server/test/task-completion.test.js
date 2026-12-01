import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeTaskCompletion } from '../entities/task-completion.js';

test('leaving DONE clears the completion date', () => {
  const current = { status: 'DONE', completed_date: '2026-11-19' };
  assert.deepEqual(
    normalizeTaskCompletion(current, { status: 'TODO', completed_date: '2026-11-19' }, '2026-11-20'),
    { status: 'TODO', completed_date: '' },
  );
});

test('entering DONE assigns the current date when none is supplied', () => {
  assert.deepEqual(
    normalizeTaskCompletion({ status: 'DOING', completed_date: '' }, { status: 'DONE' }, '2026-11-20'),
    { status: 'DONE', completed_date: '2026-11-20' },
  );
});

test('remaining DONE preserves an existing completion date', () => {
  assert.deepEqual(
    normalizeTaskCompletion({ status: 'DONE', completed_date: '2026-11-19' }, { status: 'DONE' }, '2026-11-20'),
    { status: 'DONE', completed_date: '2026-11-19' },
  );
});

test('updates without a status do not alter completion fields', () => {
  const patch = { title: 'Novo título' };
  assert.equal(normalizeTaskCompletion({ status: 'DONE', completed_date: '2026-11-19' }, patch), patch);
});
