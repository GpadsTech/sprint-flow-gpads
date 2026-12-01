import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const auditScript = resolve(projectRoot, 'scripts/audit-backup.mjs');

function completeBackup() {
  return {
    exported_at: '2026-11-19T00:00:00.000Z',
    app: 'SprintFlow IDIS',
    counts: {
      projects: 1,
      sprints: 1,
      tasks: 1,
      notes: 1,
      comments: 1,
      backlogItems: 1,
      meetings: 1,
      taskActivities: 1,
      timeEntries: 1,
      users: 1,
    },
    data: {
      projects: [{ id: 'p1', name: 'Project', members: ['u1'], created_by_id: 'u1' }],
      sprints: [{ id: 's1', name: 'Sprint', project_id: 'p1', created_by_id: 'u1' }],
      tasks: [{ id: 't1', title: 'Task', sprint_id: 's1', owner_id: 'u1', owners: ['u1'], created_by_id: 'u1' }],
      notes: [{ id: 'n1', title: 'Note', project_id: 'p1', author_id: 'u1', created_by_id: 'u1' }],
      comments: [{ id: 'c1', text: 'Comment', task_id: 't1', author_id: 'u1', created_by_id: 'u1' }],
      backlogItems: [{ id: 'b1', title: 'Backlog', project_id: 'p1', created_by_id: 'u1' }],
      meetings: [{ id: 'm1', title: 'Meeting', start_datetime: '2026-11-19T10:00:00.000Z', project_id: 'p1', attendees: ['u1'], created_by_id: 'u1' }],
      taskActivities: [{ id: 'a1', task_id: 't1', user_id: 'u1', action: 'updated', created_by_id: 'u1' }],
      timeEntries: [{ id: 'te1', task_id: 't1', user_id: 'u1', hours: 1, created_by_id: 'u1' }],
      users: [{ id: 'u1', email: 'audit@example.com', full_name: 'Audit User', role: 'admin' }],
    },
  };
}

async function runAudit(backupPath) {
  try {
    const { stdout } = await execFileAsync(process.execPath, [auditScript, backupPath], {
      cwd: projectRoot,
      windowsHide: true,
    });
    return { exitCode: 0, report: JSON.parse(stdout) };
  } catch (error) {
    if (!error.stdout) throw error;
    return { exitCode: Number(error.code), report: JSON.parse(error.stdout) };
  }
}

async function withBackupFixture(t, backup) {
  const tempBase = resolve(process.env.TEMP || tmpdir(), 'opencode');
  await mkdir(tempBase, { recursive: true });
  const directory = await mkdtemp(resolve(tempBase, 'sprintflow-audit-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const backupPath = resolve(directory, 'backup.json');
  await writeFile(backupPath, JSON.stringify(backup));
  return backupPath;
}

test('the backup audit accepts a complete ten-collection artifact', async (t) => {
  const backupPath = await withBackupFixture(t, completeBackup());
  const { exitCode, report } = await runAudit(backupPath);
  assert.equal(exitCode, 0);
  assert.deepEqual(report.missingCollections, []);
  assert.deepEqual(report.invalidCollections, []);
  assert.deepEqual(report.missingDeclaredCounts, []);
  assert.deepEqual(report.declaredCountMismatches, []);
  assert.deepEqual(report.unresolvedReferences, []);
});

test('the backup audit rejects invalid collection payloads without crashing', async (t) => {
  const backup = completeBackup();
  backup.data.meetings = { invalid: true };
  const backupPath = await withBackupFixture(t, backup);
  const { exitCode, report } = await runAudit(backupPath);
  assert.equal(exitCode, 2);
  assert.deepEqual(report.invalidCollections, ['meetings']);
  assert.deepEqual(report.missingCollections, []);
});

test('the backup audit requires a declared count for every expected collection', async (t) => {
  const backup = completeBackup();
  delete backup.counts.timeEntries;
  const backupPath = await withBackupFixture(t, backup);
  const { exitCode, report } = await runAudit(backupPath);
  assert.equal(exitCode, 2);
  assert.deepEqual(report.missingDeclaredCounts, ['timeEntries']);
});

test('the backup audit detects unresolved references in the four pending collections', async (t) => {
  const backup = completeBackup();
  backup.data.timeEntries[0].user_id = 'missing-user';
  const backupPath = await withBackupFixture(t, backup);
  const { exitCode, report } = await runAudit(backupPath);
  assert.equal(exitCode, 2);
  assert.deepEqual(report.missingCollections, []);
  assert.equal(report.unresolvedReferences.length, 1);
  assert.equal(report.unresolvedReferences[0].expectedCollection, 'User');
  assert.equal(report.unresolvedReferences[0].occurrences, 1);
});
