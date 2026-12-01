import test from 'node:test';
import assert from 'node:assert/strict';

import { pendingTaskDependencies } from './taskDependencies.js';

const task = { id: 'task-1', dependencies: ['task-done', 'task-pending', 'missing-task'] };
const allTasks = [
  { id: 'task-done', title: 'Concluída', status: 'DONE' },
  { id: 'task-pending', title: 'Pendente', status: 'DOING' },
];

test('pending task dependencies include only unresolved referenced tasks', () => {
  assert.deepEqual(pendingTaskDependencies(task, allTasks), [allTasks[1]]);
});

test('a task without dependencies has no pending dependency', () => {
  assert.deepEqual(pendingTaskDependencies({ id: 'task-2' }, allTasks), []);
});
