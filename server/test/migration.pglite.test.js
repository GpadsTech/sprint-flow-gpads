import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

let PGlite = null;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  // PGlite is optional; the DATABASE_URL integration test remains gated too.
}

const pgliteTest = PGlite ? test : test.skip;

async function applyMigrations(database) {
  const migrationsDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations');
  const filenames = (await readdir(migrationsDirectory))
    .filter((filename) => filename.endsWith('.sql'))
    .sort();
  for (const filename of filenames) {
    await database.exec(await readFile(resolve(migrationsDirectory, filename), 'utf8'));
  }
}

pgliteTest('initial migration creates the expected tables in PGlite', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  await applyMigrations(database);
  const result = await database.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN (
      'users', 'projects', 'sprints', 'tasks', 'notes', 'comments',
      'backlog_items', 'meetings', 'task_activities', 'time_entries',
      'sessions', 'auth_tokens', 'oauth_accounts', 'mfa_factors',
      'mfa_challenges', 'trusted_devices', 'files', 'email_outbox'
    ) ORDER BY table_name
  `);
  assert.equal(result.rows.length, 18);
  const fileColumns = await database.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'files'
      AND column_name IN ('sha256', 'legacy_manifest_path', 'legacy_source_kind')
    ORDER BY column_name
  `);
  assert.deepEqual(fileColumns.rows.map((row) => row.column_name), [
    'legacy_manifest_path',
    'legacy_source_kind',
    'sha256',
  ]);
  await database.query(
    `INSERT INTO users (id, email, full_name, role, email_verified) VALUES ('u1', 'u1@example.com', 'User', 'admin', true)`,
  );
  await database.query(
    `INSERT INTO projects (id, name, created_by_id) VALUES ('p1', 'Project', 'u1')`,
  );
  const project = await database.query('SELECT id, name, members FROM projects WHERE id = $1', ['p1']);
  assert.equal(project.rows[0].name, 'Project');
  assert.deepEqual(project.rows[0].members, []);
  const { createEntity } = await import('../entities/repository.js');
  const createdUser = await createEntity('User', {
    email: 'entity@example.com',
    full_name: 'Entity User',
    role: 'user',
    is_verified: true,
  }, { user: null, client: database, id: 'entity-user' });
  assert.equal(createdUser.id, 'entity-user');
  assert.equal(createdUser.is_verified, true);
  assert.equal(Object.hasOwn(createdUser, 'password_hash'), false);
});

pgliteTest('the Task entity contract accepts and persists CSV descriptions', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  await applyMigrations(database);
  const { parseEntityPayload } = await import('../entities/definitions.js');
  const { bulkCreateEntities } = await import('../entities/repository.js');
  await database.query("INSERT INTO sprints (id, name) VALUES ('sprint-1', 'CSV sprint')");

  const payload = parseEntityPayload('Task', {
    title: 'CSV task',
    description: 'Description preserved by the CSV import',
    sprint_id: 'sprint-1',
    owner_id: '',
    status: 'TODO',
    type: 'planejada',
    priority: 'media',
    complexity: 1,
    estimated_hours: 0,
    real_hours: 0,
    due_date: '',
    start_date: '',
    completed_date: '',
    has_impediment: false,
    has_rework: false,
    dod_met: false,
    approved: false,
  });
  assert.equal(payload.description, 'Description preserved by the CSV import');

  const [created] = await bulkCreateEntities('Task', [payload], {
    user: null,
    client: database,
  });
  assert.equal(created.description, 'Description preserved by the CSV import');
  const stored = await database.query('SELECT description FROM tasks WHERE id = $1', [created.id]);
  assert.equal(stored.rows[0].description, 'Description preserved by the CSV import');
});

pgliteTest('backup importer upserts entities and migrates all manifest files transactionally', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  await applyMigrations(database);
  const { importBackup } = await import('../scripts/import-backup.js');
  const { createLocalAdapter } = await import('../services/files.js');
  const backupPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../data/backup-sprintflow-2026-11-17.json');
  const manifestPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../data/legacy-files/manifest.json');
  const tempBase = resolve(process.env.TEMP || tmpdir(), 'opencode');
  await mkdir(tempBase, { recursive: true });
  const storageRoot = await mkdtemp(resolve(tempBase, 'sprintflow-legacy-'));
  t.after(() => rm(storageRoot, { recursive: true, force: true }));
  const storage = createLocalAdapter({ root: storageRoot });
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const before = createHash('sha256').update(await readFile(backupPath)).digest('hex');
  const manifestBefore = createHash('sha256').update(await readFile(manifestPath)).digest('hex');

  const result = await importBackup(null, { database, storage });
  assert.equal(result.ok, true, JSON.stringify(result, null, 2));
  assert.match(result.source.replaceAll('\\', '/'), /\/data\/backup-sprintflow-2026-11-17\.json$/);
  assert.equal(result.imported, true);
  assert.deepEqual(result.counts, {
    users: 25,
    projects: 9,
    sprints: 9,
    tasks: 308,
    notes: 12,
    comments: 26,
  });
  assert.deepEqual(
    result.missingCollections.map((entry) => entry.collection),
    ['backlogItems', 'meetings', 'taskActivities', 'timeEntries'],
  );
  assert.ok(result.missingCollections.every(
    (entry) => entry.status === 'not_present_in_backup_not_imported_not_assumed_empty',
  ));
  assert.ok(result.unresolvedReferences.length > 0);
  assert.ok(result.unresolvedReferences.some((issue) => issue.field === 'created_by_id'));
  assert.ok(result.unresolvedReferences.some((issue) => issue.field === 'owner_id'));
  assert.equal(result.referencesPreserved, true);
  assert.equal(result.filesImported, 10);
  assert.equal(result.filesFailed, 0);
  assert.equal(result.legacyUrlsRemaining, 0);
  assert.deepEqual(
    result.files.hashes.map((entry) => entry.sha256).sort(),
    manifest.files.map((entry) => entry.sha256).sort(),
  );

  const orphan = await database.query('SELECT owner_id FROM tasks WHERE id = $1', ['6a9069ab2d7f1a8b979b9f85']);
  assert.equal(orphan.rows[0].owner_id, '6a8c9086e553a50b19b17792');
  const taskCount = await database.query('SELECT count(*)::integer AS count FROM tasks');
  assert.equal(taskCount.rows[0].count, 308);
  const sourceBackup = JSON.parse(await readFile(backupPath, 'utf8'));
  const expectedDescriptions = new Map(
    sourceBackup.data.tasks.map((task) => [task.id, task.description ?? null]),
  );
  const importedDescriptions = await database.query('SELECT id, description FROM tasks');
  assert.equal(importedDescriptions.rows.length, expectedDescriptions.size);
  for (const task of importedDescriptions.rows) {
    assert.equal(task.description ?? null, expectedDescriptions.get(task.id) ?? null);
  }
  const fileCount = await database.query('SELECT count(*)::integer AS count FROM files');
  assert.equal(fileCount.rows[0].count, 10);
  const storedFiles = await database.query('SELECT id, sha256, size FROM files ORDER BY id');
  for (const file of storedFiles.rows) {
    const expected = manifest.files.find((entry) => `legacy-${entry.sha256}` === file.id);
    assert.ok(expected);
    assert.equal(file.sha256, expected.sha256);
    assert.equal(Number(file.size), expected.bytes);
    const reported = result.files.results.find((entry) => entry.file_id === file.id);
    assert.equal(await storage.exists({ key: reported.storage_key }), true);
  }
  const linkedTasks = await database.query("SELECT attachments FROM tasks WHERE attachments::text LIKE '%/api/files/%'");
  assert.equal(linkedTasks.rows.length, 8);
  for (const task of linkedTasks.rows) {
    for (const attachment of task.attachments) assert.match(attachment.url, /^\/api\/files\/legacy-[a-f0-9]{64}$/);
  }
  const linkedUsers = await database.query("SELECT photo_url FROM users WHERE photo_url LIKE '/api/files/%'");
  assert.equal(linkedUsers.rows.length, 2);
  const externalUsers = await database.query(
    "SELECT count(*)::integer AS count FROM users WHERE lower(coalesce(photo_url, '')) LIKE 'http%'",
  );
  assert.equal(externalUsers.rows[0].count, 0);
  const externalTasks = await database.query(
    `SELECT count(*)::integer AS count
       FROM tasks
      WHERE EXISTS (
        SELECT 1
          FROM jsonb_array_elements(
            CASE
              WHEN jsonb_typeof(attachments) = 'array' THEN attachments
              ELSE '[]'::jsonb
            END
          ) AS attachment
         WHERE lower(coalesce(attachment->>'url', '')) LIKE 'http%'
      )`,
  );
  assert.equal(externalTasks.rows[0].count, 0);

  const after = createHash('sha256').update(await readFile(backupPath)).digest('hex');
  assert.equal(after, before);
  const manifestAfter = createHash('sha256').update(await readFile(manifestPath)).digest('hex');
  assert.equal(manifestAfter, manifestBefore);
  for (const entry of manifest.files) {
    await access(resolve(dirname(fileURLToPath(import.meta.url)), '../..', entry.file_path));
  }

  const secondResult = await importBackup(null, { database, storage });
  assert.equal(secondResult.ok, true);
  assert.equal(secondResult.filesImported, 10);
  const secondFileCount = await database.query('SELECT count(*)::integer AS count FROM files');
  assert.equal(secondFileCount.rows[0].count, 10);
});

pgliteTest('the importer supports all ten collections without double-counting legacy time entries', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  await applyMigrations(database);
  const { importBackup } = await import('../scripts/import-backup.js');
  const { createLocalAdapter } = await import('../services/files.js');
  const tempBase = resolve(process.env.TEMP || tmpdir(), 'opencode');
  await mkdir(tempBase, { recursive: true });
  const tempRoot = await mkdtemp(resolve(tempBase, 'sprintflow-ten-collections-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const backup = {
    exported_at: '2026-11-19T00:00:00.000Z',
    app: 'SprintFlow IDIS',
    counts: {
      users: 1,
      projects: 1,
      sprints: 1,
      tasks: 1,
      notes: 1,
      comments: 1,
      backlogItems: 2,
      meetings: 1,
      taskActivities: 1,
      timeEntries: 1,
    },
    data: {
      users: [{
        id: 'u1',
        email: 'all@example.com',
        full_name: 'All Collections',
        role: 'admin',
        is_verified: true,
      }],
      projects: [{
        id: 'p1',
        name: 'Imported Project',
        members: ['u1'],
        created_by_id: 'u1',
      }],
      sprints: [{
        id: 's1',
        name: 'Imported Sprint',
        project_id: 'p1',
        status: 'ativa',
        created_by_id: 'u1',
      }],
      tasks: [{
        id: 't1',
        sprint_id: 's1',
        title: 'Imported Task',
        description: 'Imported task description',
        observations: 'Imported task observations',
        owner_id: 'u1',
        owners: ['u1'],
        real_hours: 7.5,
        created_by_id: 'u1',
      }],
      notes: [{
        id: 'n1',
        project_id: 'p1',
        title: 'Imported Note',
        content: 'Note content',
        author_id: 'u1',
        created_by_id: 'u1',
      }],
      comments: [{
        id: 'c1',
        task_id: 't1',
        text: 'Imported comment',
        author_id: 'u1',
        created_by_id: 'u1',
      }],
      backlogItems: [{
        id: 'b1',
        project_id: 'p1',
        item_type: 'epico',
        title: 'Imported Epic',
        priority: 'alta',
        estimate: 5,
        status: 'backlog',
        created_by_id: 'u1',
      }, {
        id: 'b2',
        project_id: 'p1',
        item_type: 'historia',
        title: 'Imported Story',
        parent_id: 'b1',
        priority: 'media',
        estimate: 3,
        status: 'a_fazer',
        created_by_id: 'u1',
      }],
      meetings: [{
        id: 'm1',
        title: 'Imported Meeting',
        start_datetime: '2026-11-19T10:00:00.000Z',
        end_datetime: '2026-11-19T11:00:00.000Z',
        type: 'reuniao',
        project_id: 'p1',
        attendees: ['u1'],
        created_by_name: 'All Collections',
        created_by_id: 'u1',
      }],
      taskActivities: [{
        id: 'a1',
        task_id: 't1',
        task_title: 'Imported Task',
        user_id: 'u1',
        user_name: 'All Collections',
        action: 'updated',
        created_by_id: 'u1',
      }],
      timeEntries: [{
        id: 'te1',
        task_id: 't1',
        task_title: 'Imported Task',
        user_id: 'u1',
        user_name: 'All Collections',
        hours: 2.5,
        entry_date: '2026-11-19',
        created_by_id: 'u1',
      }],
    },
  };
  const backupPath = resolve(tempRoot, 'backup.json');
  const manifestPath = resolve(tempRoot, 'manifest.json');
  await writeFile(backupPath, JSON.stringify(backup));
  await writeFile(manifestPath, JSON.stringify({
    expected_files: 0,
    migrated_files: 0,
    failed_files: 0,
    failures: [],
    files: [],
  }));
  const storageRoot = resolve(tempRoot, 'storage');
  const storage = createLocalAdapter({ root: storageRoot });

  const result = await importBackup(backupPath, {
    database,
    storage,
    manifestPath,
  });
  assert.equal(result.ok, true, JSON.stringify(result, null, 2));
  assert.deepEqual(result.missingCollections, []);
  assert.deepEqual(result.unresolvedReferences, []);
  assert.deepEqual(result.counts, backup.counts);

  const counts = {};
  for (const [collection, table] of Object.entries({
    users: 'users',
    projects: 'projects',
    sprints: 'sprints',
    tasks: 'tasks',
    notes: 'notes',
    comments: 'comments',
    backlogItems: 'backlog_items',
    meetings: 'meetings',
    taskActivities: 'task_activities',
    timeEntries: 'time_entries',
  })) {
    const query = await database.query(`SELECT count(*)::integer AS count FROM ${table}`);
    counts[collection] = query.rows[0].count;
  }
  assert.deepEqual(counts, Object.fromEntries(
    Object.entries(backup.counts).map(([collection, count]) => [collection, count]),
  ));

  const task = await database.query(
    'SELECT description, observations, real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    ['t1'],
  );
  assert.equal(task.rows[0].description, 'Imported task description');
  assert.equal(task.rows[0].observations, 'Imported task observations');
  assert.equal(Number(task.rows[0].real_hours), 7.5);
  assert.equal(Number(task.rows[0].legacy_real_hours), 5);

  const secondResult = await importBackup(backupPath, {
    database,
    storage,
    manifestPath,
  });
  assert.equal(secondResult.ok, true);
  const secondTask = await database.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    ['t1'],
  );
  assert.equal(Number(secondTask.rows[0].real_hours), 7.5);
  assert.equal(Number(secondTask.rows[0].legacy_real_hours), 5);
  const entries = await database.query('SELECT count(*)::integer AS count FROM time_entries');
  assert.equal(entries.rows[0].count, 1);
});

pgliteTest('legacy file validation failure reports the file and leaves the database unchanged', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  await applyMigrations(database);
  const { importBackup } = await import('../scripts/import-backup.js');
  const { createLocalAdapter } = await import('../services/files.js');
  const manifestPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../data/legacy-files/manifest.json');
  const tempBase = resolve(process.env.TEMP || tmpdir(), 'opencode');
  await mkdir(tempBase, { recursive: true });
  const tempRoot = await mkdtemp(resolve(tempBase, 'sprintflow-invalid-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.files[0].sha256 = '0'.repeat(64);
  const invalidManifestPath = resolve(tempRoot, 'manifest.json');
  await writeFile(invalidManifestPath, JSON.stringify(manifest));
  const storageRoot = resolve(tempRoot, 'storage');
  const storage = createLocalAdapter({ root: storageRoot });

  const result = await importBackup(null, { database, storage, manifestPath: invalidManifestPath });
  assert.equal(result.ok, false);
  assert.equal(result.imported, false);
  assert.equal(result.files.importedFiles, 0);
  assert.ok(result.files.failures.some((failure) => failure.reason === 'manifest_file_sha256_mismatch'));
  const taskCount = await database.query('SELECT count(*)::integer AS count FROM tasks');
  assert.equal(taskCount.rows[0].count, 0);
  const fileCount = await database.query('SELECT count(*)::integer AS count FROM files');
  assert.equal(fileCount.rows[0].count, 0);
});
