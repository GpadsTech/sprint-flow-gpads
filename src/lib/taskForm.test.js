import test from 'node:test';
import assert from 'node:assert/strict';

import { createTaskForm } from './taskForm.js';

test('a new task form never retains values from the previously edited task', () => {
  const form = createTaskForm({
    task: null,
    defaultSprintId: 'sprint-new',
    sprints: [{ id: 'sprint-first' }],
  });

  assert.equal(form.title, '');
  assert.equal(form.project, '');
  assert.equal(form.status, 'BACKLOG');
  assert.equal(form.priority, 'media');
  assert.equal(form.owner_id, '');
  assert.deepEqual(form.owners, []);
  assert.deepEqual(form.dependencies, []);
  assert.equal(form.sprint_id, 'sprint-new');
});

test('switching to a task replaces absent fields with the baseline', () => {
  const form = createTaskForm({
    task: { id: 'task-2', title: 'Second task', owners: ['member-2'] },
    defaultSprintId: 'sprint-1',
    sprints: [],
  });

  assert.equal(form.title, 'Second task');
  assert.equal(form.project, '');
  assert.equal(form.status, 'BACKLOG');
  assert.equal(form.observations, '');
  assert.deepEqual(form.owners, ['member-2']);
  assert.deepEqual(form.dependencies, []);
});
