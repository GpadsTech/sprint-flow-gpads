import test from 'node:test';
import assert from 'node:assert/strict';

import { canDeleteTask, canManageTask, isTaskMember } from './taskPermissions.js';

const member = { id: 'member-1', role: 'user' };
const other = { id: 'member-2', role: 'user' };
const admin = { id: 'admin-1', role: 'admin' };

test('task membership accepts the primary owner and every listed owner', () => {
  assert.equal(isTaskMember({ owner_id: member.id, owners: [] }, member), true);
  assert.equal(isTaskMember({ owner_id: other.id, owners: [member.id] }, member), true);
  assert.equal(isTaskMember({ owner_id: other.id, owners: [other.id] }, member), false);
});

test('assigned members and admins can manage task workflow data', () => {
  const task = { id: 'task-1', owner_id: other.id, owners: [member.id] };
  assert.equal(canManageTask(task, member), true);
  assert.equal(canManageTask(task, other), true);
  assert.equal(canManageTask(task, admin), true);
  assert.equal(canManageTask({ id: 'task-2', owner_id: other.id, owners: [other.id] }, member), false);
});

test('task deletion remains restricted to its creator or an administrator', () => {
  const task = { id: 'task-1', created_by_id: member.id };
  assert.equal(canDeleteTask(task, member), true);
  assert.equal(canDeleteTask(task, other), false);
  assert.equal(canDeleteTask(task, admin), true);
});
