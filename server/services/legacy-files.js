import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { storageKeyFor } from './files.js';

const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

export class LegacyFileImportError extends Error {
  constructor(entry, cause) {
    super(`Legacy file import failed for ${entry.file_id}: ${cause.message}`);
    this.name = 'LegacyFileImportError';
    this.code = 'LEGACY_FILE_IMPORT_FAILED';
    this.entry = entry;
    this.cause = cause;
  }
}

export class LegacyUrlValidationError extends Error {
  constructor(rows) {
    super('Legacy hosted URLs remain active after the legacy file import');
    this.name = 'LegacyUrlValidationError';
    this.code = 'LEGACY_URLS_REMAIN';
    this.rows = rows;
  }
}

// The legacy host names are not hardcoded in the runtime: they are derived from
// the download manifest, which is migration metadata kept outside the app.
export function isLegacyHostedUrl(value, legacyHosts) {
  if (!value || typeof value !== 'string' || !legacyHosts?.size) return false;
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return legacyHosts.has(hostname);
  } catch {
    return false;
  }
}

function manifestLegacyHosts(manifest) {
  const hosts = new Set();
  for (const raw of Array.isArray(manifest?.files) ? manifest.files : []) {
    const sourceUrl = typeof raw?.sourceUrl === 'string' ? raw.sourceUrl : '';
    try {
      hosts.add(new URL(sourceUrl).hostname.toLowerCase());
    } catch {
      // Entries without a parsable URL are reported as validation failures later.
    }
  }
  return hosts;
}

export function legacyFileId(sha256) {
  return `legacy-${String(sha256).toLowerCase()}`;
}

export function legacyFileUrl(fileId) {
  return `/api/files/${fileId}`;
}

function isInside(root, target) {
  const relativePath = relative(root, target);
  return Boolean(relativePath) && !relativePath.startsWith('..') && !isAbsolute(relativePath);
}

async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function collectBackupLegacyUrls(backup, legacyHosts) {
  const references = [];
  for (const task of Array.isArray(backup?.data?.tasks) ? backup.data.tasks : []) {
    for (const attachment of Array.isArray(task?.attachments) ? task.attachments : []) {
      if (isLegacyHostedUrl(attachment?.url, legacyHosts)) {
        references.push({
          collection: 'tasks',
          id: task.id || null,
          field: 'attachments[].url',
          value: attachment.url,
        });
      }
    }
  }
  for (const user of Array.isArray(backup?.data?.users) ? backup.data.users : []) {
    if (isLegacyHostedUrl(user?.photo_url, legacyHosts)) {
      references.push({
        collection: 'users',
        id: user.id || null,
        field: 'photo_url',
        value: user.photo_url,
      });
    }
  }
  return references;
}

function locateTarget(backup, entry, knownUsers) {
  const tasks = Array.isArray(backup?.data?.tasks) ? backup.data.tasks : [];
  const users = Array.isArray(backup?.data?.users) ? backup.data.users : [];
  if (entry.kind === 'task_attachment') {
    const task = tasks.find((candidate) => candidate?.id === entry.taskId);
    if (!task) return { error: 'task_not_found' };
    const attachment = (Array.isArray(task.attachments) ? task.attachments : []).find(
      (candidate) => candidate?.url === entry.sourceUrl,
    );
    if (!attachment) return { error: 'task_attachment_not_found' };
    const ownerCandidates = [
      attachment.uploaded_by,
      task.created_by_id,
      task.owner_id,
      ...(Array.isArray(task.owners) ? task.owners : []),
    ];
    const ownerId = ownerCandidates.find((candidate) => candidate && knownUsers.has(String(candidate)));
    if (!ownerId) return { error: 'file_owner_not_found' };
    return {
      entityType: 'Task',
      entityId: task.id,
      ownerId: String(ownerId),
      createdDate: task.created_date || null,
    };
  }
  if (entry.kind === 'profile_photo') {
    const user = users.find((candidate) => candidate?.id === entry.userId);
    if (!user) return { error: 'user_not_found' };
    if (user.photo_url !== entry.sourceUrl) return { error: 'profile_photo_url_mismatch' };
    return {
      entityType: 'User',
      entityId: user.id,
      ownerId: user.id,
      createdDate: user.created_date || null,
    };
  }
  return { error: 'unsupported_manifest_kind' };
}

function normalizeManifestEntry(raw, index) {
  const sourceUrl = typeof raw?.sourceUrl === 'string' ? raw.sourceUrl : '';
  const sourcePath = typeof raw?.file_path === 'string' ? raw.file_path : '';
  const sha256 = typeof raw?.sha256 === 'string' ? raw.sha256.toLowerCase() : '';
  return {
    index,
    sourceUrl,
    sourcePath,
    bytes: Number(raw?.bytes),
    mimeType: typeof raw?.mime_type === 'string' ? raw.mime_type.toLowerCase() : '',
    sha256,
    kind: typeof raw?.kind === 'string' ? raw.kind : '',
    taskId: raw?.taskId ? String(raw.taskId) : null,
    userId: raw?.userId ? String(raw.userId) : null,
    originalName: typeof raw?.originalName === 'string' && raw.originalName
      ? raw.originalName
      : sourcePath.split(/[\\/]/).pop() || 'legacy-file',
  };
}

export async function inspectLegacyFiles({
  manifestPath,
  backup,
  rootDirectory,
  legacyFilesDirectory,
}) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const rawFiles = Array.isArray(manifest?.files) ? manifest.files : [];
  const legacyHosts = manifestLegacyHosts(manifest);
  const failures = [];
  const entries = [];
  const replacements = new Map();
  const seenSourceUrls = new Set();
  const seenHashes = new Set();
  const knownUsers = new Set(
    (Array.isArray(backup?.data?.users) ? backup.data.users : [])
      .map((user) => user?.id)
      .filter(Boolean)
      .map((id) => String(id)),
  );

  if (!Array.isArray(manifest?.files)) {
    failures.push({ reason: 'manifest_files_not_an_array', source_path: null, sha256: null });
  }
  if (Number.isInteger(manifest?.expected_files) && manifest.expected_files !== rawFiles.length) {
    failures.push({
      reason: 'manifest_expected_files_mismatch',
      expected: manifest.expected_files,
      actual: rawFiles.length,
    });
  }
  if (Number.isInteger(manifest?.migrated_files) && manifest.migrated_files !== rawFiles.length) {
    failures.push({
      reason: 'manifest_migrated_files_mismatch',
      expected: manifest.migrated_files,
      actual: rawFiles.length,
    });
  }
  if (Number.isInteger(manifest?.failed_files) && manifest.failed_files !== 0) {
    failures.push({ reason: 'manifest_reported_failed_files', count: manifest.failed_files });
  }
  if (Array.isArray(manifest?.failures)) {
    for (const failure of manifest.failures) {
      failures.push({
        reason: 'manifest_download_failure',
        source_path: failure?.file_path || null,
        sha256: failure?.sha256 || null,
        detail: failure || null,
      });
    }
  }

  for (const raw of rawFiles) {
    const entry = normalizeManifestEntry(raw, entries.length);
    const failure = (reason, extra = {}) => failures.push({
      reason,
      source_url: entry.sourceUrl || null,
      source_path: entry.sourcePath || null,
      sha256: entry.sha256 || null,
      ...extra,
    });

    if (!entry.sourceUrl) {
      failure('manifest_source_url_missing');
      continue;
    }
    if (!entry.sourcePath) {
      failure('manifest_file_path_missing');
      continue;
    }
    if (!SHA256_PATTERN.test(entry.sha256)) {
      failure('manifest_sha256_invalid');
      continue;
    }
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0) {
      failure('manifest_bytes_invalid');
      continue;
    }
    if (!entry.mimeType) {
      failure('manifest_mime_type_missing');
      continue;
    }
    if (seenSourceUrls.has(entry.sourceUrl)) {
      failure('manifest_source_url_duplicate');
      continue;
    }
    seenSourceUrls.add(entry.sourceUrl);
    if (seenHashes.has(entry.sha256)) {
      failure('manifest_sha256_duplicate');
      continue;
    }
    seenHashes.add(entry.sha256);

    const target = locateTarget(backup, entry, knownUsers);
    if (target.error) {
      failure(target.error);
      continue;
    }

    if (isAbsolute(entry.sourcePath)) {
      failure('manifest_file_path_not_relative');
      continue;
    }
    const absolutePath = resolve(rootDirectory, entry.sourcePath);
    if (!isInside(legacyFilesDirectory, absolutePath)) {
      failure('manifest_file_path_outside_legacy_directory');
      continue;
    }

    let actualPath;
    let fileStat;
    let actualHash;
    try {
      actualPath = await realpath(absolutePath);
      if (!isInside(legacyFilesDirectory, actualPath)) {
        failure('manifest_file_symlink_outside_legacy_directory');
        continue;
      }
      fileStat = await stat(actualPath);
      if (!fileStat.isFile()) {
        failure('manifest_file_not_regular');
        continue;
      }
      actualHash = await sha256File(actualPath);
    } catch (error) {
      failure('manifest_file_unreadable', { message: error.message });
      continue;
    }
    if (fileStat.size !== entry.bytes) {
      failure('manifest_file_size_mismatch', { expected: entry.bytes, actual: fileStat.size });
      continue;
    }
    if (actualHash !== entry.sha256) {
      failure('manifest_file_sha256_mismatch', { expected: entry.sha256, actual: actualHash });
      continue;
    }

    const fileId = legacyFileId(entry.sha256);
    const url = legacyFileUrl(fileId);
    const storageKey = storageKeyFor(fileId, entry.originalName);
    const prepared = {
      ...entry,
      file_id: fileId,
      url,
      storage_key: storageKey,
      absolute_path: actualPath,
      entity_type: target.entityType,
      entity_id: target.entityId,
      owner_id: target.ownerId,
      mime_type: entry.mimeType,
      created_date: target.createdDate,
    };
    entries.push(prepared);
    replacements.set(entry.sourceUrl, prepared);
  }

  const legacyReferences = collectBackupLegacyUrls(backup, legacyHosts);
  for (const reference of legacyReferences) {
    if (!replacements.has(reference.value)) {
      failures.push({
        reason: 'legacy_url_missing_from_manifest',
        ...reference,
      });
    }
  }

  return {
    manifest,
    manifestPath,
    legacyHosts: [...legacyHosts],
    entries,
    failures,
    replacements,
    legacyReferences,
  };
}

export async function persistLegacyFiles({
  entries,
  client,
  storage,
  manifestPath,
  uploadedKeys = [],
}) {
  const results = [];
  for (const entry of entries) {
    try {
      const exists = await storage.exists({ key: entry.storage_key });
      if (!exists) {
        // Track the key before the write: a provider can create a partial
        // object and then fail. The transaction-level cleanup can then retry
        // deletion and report any remaining orphan instead of swallowing it.
        uploadedKeys.push(entry.storage_key);
        await storage.put({
          key: entry.storage_key,
          body: createReadStream(entry.absolute_path),
          mimeType: entry.mimeType,
        });
      }

      await client.query(
        `INSERT INTO files
           (id, owner_id, storage_driver, storage_key, name, mime_type, size,
            entity_type, entity_id, sha256, legacy_manifest_path, legacy_source_kind)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (id) DO UPDATE SET
           owner_id = EXCLUDED.owner_id,
           storage_driver = EXCLUDED.storage_driver,
           storage_key = EXCLUDED.storage_key,
           name = EXCLUDED.name,
           mime_type = EXCLUDED.mime_type,
           size = EXCLUDED.size,
           entity_type = EXCLUDED.entity_type,
           entity_id = EXCLUDED.entity_id,
           sha256 = EXCLUDED.sha256,
           legacy_manifest_path = EXCLUDED.legacy_manifest_path,
           legacy_source_kind = EXCLUDED.legacy_source_kind`,
        [
          entry.file_id,
          entry.owner_id,
          storage.driver,
          entry.storage_key,
          entry.originalName,
          entry.mimeType,
          entry.bytes,
          entry.entity_type,
          entry.entity_id,
          entry.sha256,
          manifestPath,
          entry.kind,
        ],
      );
      results.push(entry);
    } catch (error) {
      throw new LegacyFileImportError(entry, error);
    }
  }
  return results;
}

export async function findRemainingLegacyUrls(client, legacyHosts = []) {
  const hosts = (Array.isArray(legacyHosts) ? legacyHosts : [])
    .map((host) => String(host || '').trim().toLowerCase())
    .filter(Boolean);
  if (!hosts.length) return { count: 0, rows: [] };
  const patterns = hosts.map((host) => `%${host}%`);
  const users = await client.query(
    `SELECT id, photo_url
       FROM users
      WHERE lower(coalesce(photo_url, '')) LIKE ANY($1::text[])`,
    [patterns],
  );
  const tasks = await client.query(
    `SELECT id, attachments
       FROM tasks
      WHERE EXISTS (
        SELECT 1
          FROM jsonb_array_elements(
            CASE
              WHEN jsonb_typeof(attachments) = 'array' THEN attachments
              ELSE '[]'::jsonb
            END
          ) AS attachment
         WHERE lower(coalesce(attachment->>'url', '')) LIKE ANY($1::text[])
      )`,
    [patterns],
  );
  const rows = [
    ...users.rows.map((row) => ({ collection: 'users', id: row.id, field: 'photo_url', value: row.photo_url })),
    ...tasks.rows.map((row) => ({ collection: 'tasks', id: row.id, field: 'attachments[].url', value: row.attachments })),
  ];
  return { count: rows.length, rows };
}

export function publicLegacyFileResult(entry, status = 'imported') {
  return {
    status,
    file_id: entry.file_id,
    kind: entry.kind,
    entity_type: entry.entity_type,
    entity_id: entry.entity_id,
    owner_id: entry.owner_id,
    name: entry.originalName,
    bytes: entry.bytes,
    mime_type: entry.mimeType,
    sha256: entry.sha256,
    source_url: entry.sourceUrl,
    source_path: entry.sourcePath,
    storage_key: entry.storage_key,
    url: entry.url,
  };
}
