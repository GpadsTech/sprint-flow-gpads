import { access, readFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool } from '../db/pool.js';
import { getEntityDefinition } from '../entities/definitions.js';
import { createStorageAdapter } from '../services/files.js';
import {
  findRemainingLegacyUrls,
  inspectLegacyFiles,
  LegacyFileImportError,
  LegacyUrlValidationError,
  persistLegacyFiles,
  publicLegacyFileResult,
} from '../services/legacy-files.js';

const projectRootDirectory = resolve(fileURLToPath(import.meta.url), '../../..');
const preferredBackupPath = resolve(projectRootDirectory, 'data/backup-sprintflow-2026-11-17.json');
const legacyBackupPath = resolve(projectRootDirectory, 'src/data/backup-sprintflow-2026-11-17.json');
const preferredManifestPath = resolve(projectRootDirectory, 'data/legacy-files/manifest.json');
const collectionMap = Object.freeze({
  users: 'User',
  projects: 'Project',
  sprints: 'Sprint',
  tasks: 'Task',
  notes: 'Note',
  comments: 'Comment',
  backlogItems: 'BacklogItem',
  meetings: 'Meeting',
  taskActivities: 'TaskActivity',
  timeEntries: 'TimeEntry',
});
const collectionOrder = [
  'users',
  'projects',
  'sprints',
  'tasks',
  'notes',
  'comments',
  'backlogItems',
  'meetings',
  'taskActivities',
  'timeEntries',
];
const importOrder = [
  'users',
  // Time entries are loaded before tasks on purpose. Legacy task totals already
  // include their entries; the task trigger then derives the non-entry baseline
  // instead of counting the same hours twice.
  'timeEntries',
  'projects',
  'sprints',
  'tasks',
  'notes',
  'comments',
  'backlogItems',
  'meetings',
  'taskActivities',
];

function reportFatalIssues(issues) {
  return {
    ok: false,
    imported: false,
    missingCollections: [],
    unresolvedReferences: issues,
    referencesPreserved: false,
    message: 'Import aborted because IDs or unique ownership constraints could not be resolved. No records were partially imported.',
  };
}

function isFatalReferenceIssue(issue) {
  return ['missing_or_invalid_id', 'email_belongs_to_different_existing_user', 'duplicate_email_in_backup'].includes(issue.reason);
}

async function inspectBackup(backup) {
  if (!backup || typeof backup !== 'object' || !backup.data || typeof backup.data !== 'object') {
    throw new Error('Backup JSON must contain a data object');
  }
  const missingCollections = collectionOrder.filter((collection) => !Object.hasOwn(backup.data, collection));
  const presentCollections = collectionOrder.filter((collection) => Object.hasOwn(backup.data, collection));
  for (const collection of presentCollections) {
    if (!Array.isArray(backup.data[collection])) throw new Error(`Backup collection ${collection} must be an array`);
  }
  return { missingCollections, presentCollections };
}

function userReferences(collection, row) {
  const references = [];
  const add = (field, value) => {
    if (value !== undefined && value !== null && value !== '') references.push({ collection, id: row.id, field, value: String(value) });
  };
  add('created_by_id', row.created_by_id);
  if (collection === 'users') return references;
  if (collection === 'tasks') {
    add('owner_id', row.owner_id);
    for (const owner of Array.isArray(row.owners) ? row.owners : []) add('owners', owner);
  }
  if (collection === 'notes' || collection === 'comments') add('author_id', row.author_id);
  if (collection === 'projects') {
    for (const member of Array.isArray(row.members) ? row.members : []) add('members', member);
  }
  if (collection === 'meetings') {
    for (const attendee of Array.isArray(row.attendees) ? row.attendees : []) add('attendees', attendee);
  }
  if (collection === 'taskActivities' || collection === 'timeEntries') add('user_id', row.user_id);
  return references;
}

function relationReferences(collection, row) {
  const references = [];
  const add = (field, value, target) => {
    if (value !== undefined && value !== null && value !== '') references.push({ collection, id: row.id, field, value: String(value), target });
  };
  if (collection === 'sprints') add('project_id', row.project_id, 'projects');
  if (collection === 'tasks') {
    add('sprint_id', row.sprint_id, 'sprints');
    for (const dependency of Array.isArray(row.dependencies) ? row.dependencies : []) {
      add('dependencies', dependency, 'tasks');
    }
  }
  if (collection === 'notes') add('project_id', row.project_id, 'projects');
  if (collection === 'comments') add('task_id', row.task_id, 'tasks');
  if (collection === 'backlogItems') {
    add('project_id', row.project_id, 'projects');
    add('parent_id', row.parent_id, 'backlogItems');
  }
  if (collection === 'meetings') add('project_id', row.project_id, 'projects');
  if (collection === 'taskActivities' || collection === 'timeEntries') {
    add('task_id', row.task_id, 'tasks');
  }
  return references;
}

async function collectExistingIds(database) {
  const [users, projects, sprints, tasks, notes, comments, backlogItems, meetings, taskActivities, timeEntries] = await Promise.all([
    database.query('SELECT id, lower(email) AS email FROM users'),
    database.query('SELECT id FROM projects'),
    database.query('SELECT id FROM sprints'),
    database.query('SELECT id FROM tasks'),
    database.query('SELECT id FROM notes'),
    database.query('SELECT id FROM comments'),
    database.query('SELECT id FROM backlog_items'),
    database.query('SELECT id FROM meetings'),
    database.query('SELECT id FROM task_activities'),
    database.query('SELECT id FROM time_entries'),
  ]);
  return {
    users: new Set(users.rows.map((row) => row.id)),
    projects: new Set(projects.rows.map((row) => row.id)),
    sprints: new Set(sprints.rows.map((row) => row.id)),
    tasks: new Set(tasks.rows.map((row) => row.id)),
    notes: new Set(notes.rows.map((row) => row.id)),
    comments: new Set(comments.rows.map((row) => row.id)),
    backlogItems: new Set(backlogItems.rows.map((row) => row.id)),
    meetings: new Set(meetings.rows.map((row) => row.id)),
    taskActivities: new Set(taskActivities.rows.map((row) => row.id)),
    timeEntries: new Set(timeEntries.rows.map((row) => row.id)),
    userEmails: new Map(users.rows.filter((row) => row.email).map((row) => [row.email, row.id])),
  };
}

function inspectReferences(backup, presentCollections, existing) {
  const issues = [];
  const known = {
    users: new Set(existing.users),
    projects: new Set(existing.projects),
    sprints: new Set(existing.sprints),
    tasks: new Set(existing.tasks),
    notes: new Set(existing.notes),
    comments: new Set(existing.comments),
    backlogItems: new Set(existing.backlogItems),
    meetings: new Set(existing.meetings),
    taskActivities: new Set(existing.taskActivities),
    timeEntries: new Set(existing.timeEntries),
  };
  for (const collection of presentCollections) {
    for (const row of backup.data[collection]) {
      if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id) {
        issues.push({ collection, id: row?.id || null, field: 'id', value: row?.id || null, reason: 'missing_or_invalid_id' });
        continue;
      }
      if (!known[collection]) known[collection] = new Set();
      known[collection].add(row.id);
    }
  }

  for (const collection of presentCollections) {
    for (const row of backup.data[collection]) {
      if (!row?.id) continue;
      for (const reference of userReferences(collection, row)) {
        if (!known.users.has(reference.value)) issues.push({ ...reference, reason: 'unresolved_user_reference' });
      }
      for (const reference of relationReferences(collection, row)) {
        if (!known[reference.target].has(reference.value)) {
          issues.push({ ...reference, reason: `unresolved_${reference.target.slice(0, -1)}_reference` });
        }
      }
    }
  }

  const emails = new Map();
  for (const row of presentCollections.includes('users') ? backup.data.users : []) {
    const email = String(row.email || '').trim().toLowerCase();
    if (!email) continue;
    const existingId = existing.userEmails.get(email);
    if (existingId && existingId !== row.id) {
      issues.push({ collection: 'users', id: row.id, field: 'email', value: email, reason: 'email_belongs_to_different_existing_user' });
    }
    if (emails.has(email) && emails.get(email) !== row.id) {
      issues.push({ collection: 'users', id: row.id, field: 'email', value: email, reason: 'duplicate_email_in_backup' });
    }
    emails.set(email, row.id);
  }
  return issues;
}

async function upsertUsers(rows, client, replacements = new Map()) {
  for (const row of rows) {
    await client.query(
      `INSERT INTO users
         (id, email, full_name, role, initials, color, role_title, cells, photo_url, email_verified,
          disabled, disabled_reason, force_password_reset, created_date, updated_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (id) DO UPDATE SET
         email = EXCLUDED.email,
         full_name = EXCLUDED.full_name,
         role = EXCLUDED.role,
         initials = EXCLUDED.initials,
         color = EXCLUDED.color,
         role_title = EXCLUDED.role_title,
         cells = EXCLUDED.cells,
         photo_url = EXCLUDED.photo_url,
         email_verified = users.email_verified OR EXCLUDED.email_verified,
         disabled = EXCLUDED.disabled,
         disabled_reason = EXCLUDED.disabled_reason,
         force_password_reset = EXCLUDED.force_password_reset,
         updated_date = EXCLUDED.updated_date`,
      [
        row.id,
        row.email || null,
        row.full_name || null,
        row.role || 'user',
        row.initials || null,
        row.color || '#4A7BC7',
        row.role_title || null,
        Array.isArray(row.cells) ? row.cells : [],
        replacements.get(row.photo_url)?.url || row.photo_url || null,
        Boolean(row.is_verified),
        Boolean(row.disabled),
        row.disabled_reason || null,
        Boolean(row.force_password_reset),
        row.created_date || new Date().toISOString(),
        row.updated_date || new Date().toISOString(),
      ],
    );
  }
}

async function upsertCollection(collection, rows, client, replacements = new Map()) {
  const entityName = collectionMap[collection];
  const definition = getEntityDefinition(entityName);
  for (const row of rows) {
    const fields = Object.keys(definition.fields).filter((field) => Object.hasOwn(row, field));
    const columns = ['id', ...fields, 'created_date', 'updated_date', 'created_by_id'];
    const values = [row.id];
    for (const field of fields) {
      let value = row[field];
      if (value === '' && ['project_id', 'sprint_id', 'task_id', 'parent_id', 'owner_id', 'author_id', 'user_id'].includes(field)) {
        value = null;
      }
      if (collection === 'tasks' && field === 'attachments' && Array.isArray(value)) {
        value = value.map((attachment) => {
          const replacement = attachment?.url ? replacements.get(attachment.url) : null;
          return replacement ? { ...attachment, url: replacement.url } : attachment;
        });
        value = JSON.stringify(value);
      }
      values.push(value);
    }
    values.push(row.created_date || new Date().toISOString());
    values.push(row.updated_date || new Date().toISOString());
    values.push(row.created_by_id || null);
    const placeholders = values.map((_, index) => `$${index + 1}`);
    const assignments = fields.map((field) => `"${field}" = EXCLUDED."${field}"`);
    assignments.push('"updated_date" = EXCLUDED."updated_date"', '"created_by_id" = EXCLUDED."created_by_id"');
    await client.query(
      `INSERT INTO "${definition.table}" (${columns.map((column) => `"${column}"`).join(', ')})
       VALUES (${placeholders.join(', ')})
       ON CONFLICT (id) DO UPDATE SET ${assignments.join(', ')}`,
      values,
    );
  }
}

async function defaultBackupPath() {
  try {
    await access(preferredBackupPath);
    return preferredBackupPath;
  } catch {
    await access(legacyBackupPath);
    return legacyBackupPath;
  }
}

async function runTransaction(database, work) {
  const connection = typeof database.connect === 'function' ? await database.connect() : database;
  const ownsConnection = typeof database.connect === 'function';
  try {
    await connection.query('BEGIN');
    const result = await work(connection);
    await connection.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await connection.query('ROLLBACK');
    } catch {
      // Preserve the original failure.
    }
    throw error;
  } finally {
    if (ownsConnection) connection.release();
  }
}

function projectRelativePath(path) {
  return relative(projectRootDirectory, path).replaceAll('\\', '/');
}

function fileReport(plan, { status, results = [], failures = [] }) {
  const importedFiles = status === 'imported' ? results.length : 0;
  return {
    status,
    manifest: projectRelativePath(plan.manifestPath),
    expectedFiles: Number.isInteger(plan.manifest?.expected_files) ? plan.manifest.expected_files : plan.entries.length,
    manifestMigratedFiles: Number.isInteger(plan.manifest?.migrated_files) ? plan.manifest.migrated_files : null,
    importedFiles,
    failedFiles: failures.length,
    results: (results.length ? results : plan.entries).map((entry) => publicLegacyFileResult(
      entry,
      results.length ? 'imported' : 'not_imported',
    )),
    failures,
    hashes: plan.entries.map((entry) => ({
      sha256: entry.sha256,
      file_id: entry.file_id,
      url: entry.url,
    })),
  };
}

function failedFileImportReport({
  sourcePath,
  missingCollections,
  unresolvedReferences,
  plan,
  failures,
  message,
  cleanupFailures = [],
}) {
  return {
    ok: false,
    imported: false,
    source: sourcePath,
    importedCollections: [],
    missingCollections: missingCollections.map((collection) => ({
      collection,
      status: 'not_present_in_backup_not_imported_not_assumed_empty',
    })),
    counts: {},
    unresolvedReferences,
    referencesPreserved: true,
    files: fileReport(plan, { status: 'failed', failures }),
    filesImported: 0,
    filesFailed: failures.length,
    legacyUrlsRemaining: null,
    storageCleanupFailures: cleanupFailures,
    message,
  };
}

async function cleanupUploadedFiles(storage, uploadedKeys) {
  const failures = [];
  for (const key of new Set(uploadedKeys)) {
    try {
      await storage.delete({ key });
    } catch (error) {
      failures.push({ key, message: error.message });
    }
  }
  return failures;
}

export async function importBackup(path = null, {
  database = getPool(),
  manifestPath = null,
  storage = null,
  rootDirectory = projectRootDirectory,
  filesDirectory = null,
} = {}) {
  const sourcePath = path ? resolve(path) : await defaultBackupPath();
  const manifestSourcePath = manifestPath ? resolve(manifestPath) : preferredManifestPath;
  const raw = await readFile(sourcePath, 'utf8');
  const backup = JSON.parse(raw);
  const { missingCollections, presentCollections } = await inspectBackup(backup);
  const existing = await collectExistingIds(database);
  const unresolvedReferences = inspectReferences(backup, presentCollections, existing);
  const fatalIssues = unresolvedReferences.filter(isFatalReferenceIssue);
  if (fatalIssues.length) return reportFatalIssues(fatalIssues);

  let filePlan;
  try {
    filePlan = await inspectLegacyFiles({
      manifestPath: manifestSourcePath,
      backup,
      rootDirectory,
      legacyFilesDirectory: filesDirectory
        ? resolve(filesDirectory)
        : resolve(rootDirectory, 'data/legacy-files'),
    });
  } catch (error) {
    const emptyPlan = {
      manifestPath: manifestSourcePath,
      manifest: {},
      entries: [],
    };
    return failedFileImportReport({
      sourcePath,
      presentCollections,
      missingCollections,
      unresolvedReferences,
      plan: emptyPlan,
      failures: [{ reason: 'manifest_validation_failed', message: error.message }],
      message: 'Legacy file manifest validation failed. No database records were imported.',
    });
  }
  if (filePlan.failures.length) {
    return failedFileImportReport({
      sourcePath,
      presentCollections,
      missingCollections,
      unresolvedReferences,
      plan: filePlan,
      failures: filePlan.failures,
      message: 'Legacy file manifest validation failed. No database records were imported.',
    });
  }

  const storageAdapter = storage || createStorageAdapter();
  const uploadedKeys = [];
  const counts = {};
  let importedFiles = [];
  try {
    await runTransaction(database, async (client) => {
      for (const collection of importOrder) {
        if (!presentCollections.includes(collection)) continue;
        const rows = backup.data[collection];
        if (collection === 'users') await upsertUsers(rows, client, filePlan.replacements);
        else await upsertCollection(collection, rows, client, filePlan.replacements);
        counts[collection] = rows.length;
      }
      importedFiles = await persistLegacyFiles({
        entries: filePlan.entries,
        client,
        storage: storageAdapter,
        manifestPath: projectRelativePath(filePlan.manifestPath),
        uploadedKeys,
      });
      const remaining = await findRemainingLegacyUrls(client, filePlan.legacyHosts);
      if (remaining.count) throw new LegacyUrlValidationError(remaining.rows);
      // A restore that leaves no active administrator locks the whole team out.
      const administrators = await client.query(
        "SELECT count(*)::integer AS count FROM users WHERE role = 'admin' AND disabled = false",
      );
      if (!administrators.rows[0].count) {
        throw new Error('The backup does not contain an active administrator account. The import was rolled back.');
      }
    });
  } catch (error) {
    const cleanupFailures = await cleanupUploadedFiles(storageAdapter, uploadedKeys);
    if (error instanceof LegacyFileImportError) {
      const entry = error.entry;
      return failedFileImportReport({
        sourcePath,
        presentCollections,
        missingCollections,
        unresolvedReferences,
        plan: filePlan,
        failures: [{
          reason: 'legacy_file_import_failed',
          source_url: entry.sourceUrl,
          source_path: entry.sourcePath,
          sha256: entry.sha256,
          file_id: entry.file_id,
          message: error.cause?.message || error.message,
        }],
        cleanupFailures,
        message: 'Legacy file import failed. The database transaction was rolled back and newly uploaded objects were removed.',
      });
    }
    if (error instanceof LegacyUrlValidationError) {
      return failedFileImportReport({
        sourcePath,
        presentCollections,
        missingCollections,
        unresolvedReferences,
        plan: filePlan,
        failures: error.rows.map((row) => ({ reason: 'legacy_url_remaining', ...row })),
        cleanupFailures,
        message: 'Legacy file import was rolled back because legacy hosted URLs would remain active in the database.',
      });
    }
    throw error;
  }

  return {
    ok: true,
    imported: true,
    source: sourcePath,
    importedCollections: presentCollections,
    missingCollections: missingCollections.map((collection) => ({
      collection,
      status: 'not_present_in_backup_not_imported_not_assumed_empty',
    })),
    counts,
    unresolvedReferences,
    referencesPreserved: true,
    files: fileReport(filePlan, { status: 'imported', results: importedFiles }),
    filesImported: importedFiles.length,
    filesFailed: 0,
    legacyUrlsRemaining: 0,
    message: unresolvedReferences.length
      ? 'Import completed. Legacy files were migrated and unresolved entity references were preserved verbatim.'
      : 'Import completed with legacy files migrated and no unresolved entity references.',
  };
}

function parseArguments(argv) {
  let backupPath = null;
  let manifestPath = null;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--manifest') {
      manifestPath = argv[index + 1] || null;
      index += 1;
    } else if (argument.startsWith('--manifest=')) {
      manifestPath = argument.slice('--manifest='.length);
    } else if (!backupPath) {
      backupPath = argument;
    }
  }
  return { backupPath, manifestPath };
}

async function main() {
  const { backupPath, manifestPath } = parseArguments(process.argv.slice(2));
  const result = await importBackup(backupPath, { manifestPath });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main()
    .catch((error) => {
      console.error(JSON.stringify({ ok: false, imported: false, error: error.message }, null, 2));
      process.exitCode = 1;
    });
}
