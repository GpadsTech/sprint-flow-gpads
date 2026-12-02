import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedTaskPatch, canBulkCreate, canCreate, canDelete, canRead, canUpdate } from '../entities/permissions.js';

const admin = { id: 'admin-1', role: 'admin' };
const member = { id: 'member-1', role: 'user' };
const other = { id: 'member-2', role: 'user' };

test('admin-only entities cannot be created by ordinary users', () => {
  assert.equal(canCreate('Project', member), false);
  assert.equal(canCreate('Sprint', member), false);
  assert.equal(canCreate('Task', member), false);
  assert.equal(canCreate('BacklogItem', member), false);
  assert.equal(canCreate('Project', admin), true);
});

test('bulk creation is reserved for administrators', () => {
  assert.equal(canBulkCreate('Task', admin), true);
  assert.equal(canBulkCreate('Task', member), false);
  assert.equal(canBulkCreate('TaskActivity', member), false);
  assert.equal(canBulkCreate('Task', null), false);
});

test('effective task update permissions preserve audited member workflow access', () => {
  const task = { id: 'task-1', owner_id: member.id, owners: [member.id] };
  assert.equal(canUpdate('Task', member, task, { status: 'DOING' }), true);
  assert.equal(canUpdate('Task', member, task, { status: 'DONE', completed_date: '2026-11-18' }), true);
  assert.equal(canUpdate('Task', member, task, { completed_date: '2026-11-18' }), true);
  assert.equal(canUpdate('Task', member, task, { attachments: [] }), true);
  assert.equal(canUpdate('Task', member, task, { dependencies: [] }), true);
  assert.equal(canUpdate('Task', member, task, { estimated_hours: 8 }), false);
  assert.equal(canUpdate('Task', member, task, { status: 'DOING', estimated_hours: 8 }), false);
  assert.deepEqual(allowedTaskPatch(member, { status: 'DOING', estimated_hours: 8 }), { status: 'DOING' });
  assert.equal(canUpdate('Task', other, task, { status: 'DOING' }), false);

  // Administrators retain the effective ability to update every task field,
  // even though the declarative legacy rules are admin-only for updates.
  assert.equal(canUpdate('Task', admin, task, { estimated_hours: 8, real_hours: 10 }), true);
  assert.deepEqual(
    allowedTaskPatch(admin, { estimated_hours: 8, real_hours: 10 }),
    { estimated_hours: 8, real_hours: 10 },
  );
});

test('notes and comments are editable by their authors', () => {
  const record = { id: 'record-1', author_id: member.id, created_by_id: member.id };
  assert.equal(canUpdate('Note', member, record, { title: 'x' }), true);
  assert.equal(canDelete('Comment', member, record), true);
  assert.equal(canUpdate('Note', other, record, { title: 'x' }), false);
});

test('projects are readable by creator, member, and admin only', () => {
  const record = { created_by_id: admin.id, members: [member.id] };
  assert.equal(canRead('Project', member, record), true);
  assert.equal(canRead('Project', other, record), false);
  assert.equal(canRead('Project', admin, record), true);
});

test('time entries are limited to their owner and administrators', () => {
  const record = { user_id: member.id };
  assert.equal(canRead('TimeEntry', member, record), true);
  assert.equal(canRead('TimeEntry', other, record), false);
  assert.equal(canRead('TimeEntry', admin, record), true);
  assert.equal(canDelete('TimeEntry', member, record), true);
  assert.equal(canDelete('TimeEntry', other, record), false);
});
