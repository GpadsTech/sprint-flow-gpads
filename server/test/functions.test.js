import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupData, notifyMeetingAttendees } from '../routes/functions.js';

let PGlite = null;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  // PGlite is optional in installations that only run the PostgreSQL integration suite.
}

const pgliteTest = PGlite ? test : test.skip;

async function createDatabase(t) {
  const database = new PGlite();
  t.after(() => database.close());
  const migration = resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations/001_initial.sql');
  await database.exec(await readFile(migration, 'utf8'));
  return database;
}

pgliteTest('meeting notifications authorize the creator or an admin and use only persisted data', async (t) => {
  const database = await createDatabase(t);
  await database.query(
    `INSERT INTO users (id, email, full_name, role, email_verified) VALUES
      ('creator', 'creator@example.com', 'Creator User', 'user', true),
      ('admin', 'admin@example.com', 'Admin User', 'admin', true),
      ('unrelated', 'unrelated@example.com', 'Unrelated User', 'user', true),
      ('attendee', 'attendee@example.com', 'Persisted Attendee', 'user', true),
      ('outsider', 'outsider@example.com', 'Outsider User', 'user', true)`,
  );
  await database.query(
    `INSERT INTO meetings
       (id, title, start_datetime, location, description, type, attendees, created_by_name, created_by_id)
     VALUES
       ('meeting-1', 'Persisted planning meeting', '2026-11-20T13:30:00.000Z', 'Persisted room',
        'Persisted description', 'teste', ARRAY['attendee'], 'Persisted Organizer', 'creator')`,
  );

  const queued = [];
  const dependencies = {
    database,
    queue: async (message) => queued.push(message),
  };

  await assert.rejects(
    notifyMeetingAttendees(
      {
        meeting_id: 'meeting-1',
        title: 'Forged title',
        attendee_ids: ['outsider'],
      },
      { authUser: { id: 'unrelated' } },
      dependencies,
    ),
    (error) => error?.name === 'ZodError',
  );
  assert.equal(queued.length, 0);

  await assert.rejects(
    notifyMeetingAttendees(
      { meeting_id: 'meeting-1' },
      { authUser: { id: 'unrelated' } },
      dependencies,
    ),
    (error) => error?.statusCode === 403 && error?.code === 'PERMISSION_DENIED',
  );
  assert.equal(queued.length, 0);

  const creatorResult = await notifyMeetingAttendees(
    { meeting_id: 'meeting-1' },
    { authUser: { id: 'creator' } },
    dependencies,
  );
  assert.equal(creatorResult.queued, 1);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].to, 'attendee@example.com');
  assert.match(queued[0].subject, /Persisted planning meeting/);
  assert.match(queued[0].html, /Persisted room/);
  assert.match(queued[0].html, /Persisted description/);
  assert.match(queued[0].html, /Persisted Organizer/);
  assert.equal(queued[0].html.includes('Forged title'), false);
  assert.equal(queued[0].html.includes('outsider@example.com'), false);

  queued.length = 0;
  const adminResult = await notifyMeetingAttendees(
    { meeting_id: 'meeting-1' },
    { authUser: { id: 'admin' } },
    dependencies,
  );
  assert.equal(adminResult.queued, 1);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].to, 'attendee@example.com');

  await assert.rejects(
    notifyMeetingAttendees(
      { meeting_id: 'missing-meeting' },
      { authUser: { id: 'creator' } },
      dependencies,
    ),
    (error) => error?.statusCode === 404 && error?.code === 'NOT_FOUND',
  );
});

test('backup export paginates beyond 5,000 rows and reports authoritative complete counts', async () => {
  const totals = {
    Project: 1,
    Sprint: 1,
    Task: 5001,
    Note: 1,
    Comment: 1,
    BacklogItem: 1,
    Meeting: 1,
    TaskActivity: 1,
    TimeEntry: 1,
    User: 1,
  };
  const listCalls = [];
  const database = {
    query: async () => ({ rows: [{ id: 'admin', role: 'admin' }] }),
  };
  const count = async (name) => totals[name];
  const list = async (name, options) => {
    listCalls.push({ name, limit: options.limit, offset: options.offset });
    const start = options.offset || 0;
    const remaining = Math.max(0, totals[name] - start);
    const length = Math.min(options.limit, remaining);
    return Array.from({ length }, (_, index) => ({ id: `${name}-${start + index}` }));
  };

  const result = await backupData(
    { authUser: { id: 'admin' } },
    {
      database,
      count,
      list,
      transaction: async (work) => work(database),
    },
  );

  assert.equal(result.counts.tasks, 5001);
  assert.equal(result.data.tasks.length, 5001);
  assert.equal(result.completeness.complete, true);
  assert.equal(result.completeness.total_expected, 5010);
  assert.equal(result.completeness.total_exported, 5010);
  assert.deepEqual(result.completeness.entities.tasks, {
    expected: 5001,
    exported: 5001,
    complete: true,
  });
  assert.deepEqual(
    listCalls.filter((call) => call.name === 'Task'),
    [
      { name: 'Task', limit: 5000, offset: 0 },
      { name: 'Task', limit: 5000, offset: 5000 },
    ],
  );
  assert.equal(listCalls.some((call) => call.limit > 5000), false);
  assert.deepEqual(Object.keys(result.data), [
    'projects',
    'sprints',
    'tasks',
    'notes',
    'comments',
    'backlogItems',
    'meetings',
    'taskActivities',
    'timeEntries',
    'users',
  ]);
});

test('backup export rejects authenticated non-admin users before listing data', async () => {
  let listed = false;
  await assert.rejects(
    backupData(
      { authUser: { id: 'regular-user' } },
      {
        database: {
          query: async () => ({ rows: [{ id: 'regular-user', role: 'user' }] }),
        },
        count: async () => 0,
        list: async () => {
          listed = true;
          return [];
        },
        transaction: async (work) => work({}),
      },
    ),
    (error) => error?.statusCode === 403 && error?.code === 'PERMISSION_DENIED',
  );
  assert.equal(listed, false);
});
