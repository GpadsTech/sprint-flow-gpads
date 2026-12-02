import { randomUUID } from 'node:crypto';
import config from '../config.js';
import { getPool } from '../db/pool.js';
import { canRead } from '../entities/permissions.js';
import { getRawEntity } from '../entities/repository.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { createLocalAdapter, createS3Adapter, createStorageAdapter, storageKeyFor } from '../services/files.js';
import { authenticate } from './auth.js';

// A file that belongs to an entity (a task attachment or a profile photo) follows
// the read permission of that entity. Files that are not linked to an entity stay
// private to their uploader.
async function canAccessLinkedFile(file, user) {
  if (!file.entity_type || !file.entity_id) return false;
  if (file.entity_type !== 'Task' && file.entity_type !== 'User') return false;
  const record = await getRawEntity(file.entity_type, file.entity_id);
  if (!record) return false;
  return canRead(file.entity_type, user, record);
}

// Cleanup failures must never be swallowed: an orphaned object is an
// operational incident even when the original upload request still fails.
export async function cleanupStoredObject({ storage, key, request, reason }) {
  try {
    await storage.delete({ key });
    return { cleaned: true, error: null };
  } catch (error) {
    request.log.error(
      { err: error, storageKey: key, reason },
      'Storage object cleanup failed',
    );
    return { cleaned: false, error };
  }
}

export default async function fileRoutes(fastify) {
  const storage = createStorageAdapter();

  fastify.post('/api/files', { preHandler: authenticate }, async (request) => {
    if (!request.isMultipart()) throw badRequest('A multipart/form-data request is required', 'INVALID_MULTIPART');
    let part;
    try {
      part = await request.file({ limits: { fileSize: config.MAX_UPLOAD_BYTES, files: 1 } });
    } catch (error) {
      if (error.code === 'FST_REQ_FILE_TOO_LARGE' || error.statusCode === 413) {
        throw badRequest(`The file exceeds the ${config.MAX_UPLOAD_BYTES}-byte limit`, 'FILE_TOO_LARGE');
      }
      throw error;
    }
    if (!part) throw badRequest('A file is required', 'FILE_REQUIRED');
    const mimeType = String(part.mimetype || 'application/octet-stream').toLowerCase();
    if (!config.allowedMimeTypes.has(mimeType)) {
      throw badRequest(`MIME type ${mimeType} is not allowed`, 'MIME_TYPE_NOT_ALLOWED');
    }
    const fileId = randomUUID();
    const key = storageKeyFor(fileId, part.filename);
    let stored;
    try {
      stored = await storage.put({ key, body: part.file, mimeType });
    } catch (error) {
      // A partial object must never survive a failed upload.
      await cleanupStoredObject({ storage, key, request, reason: 'upload_failed' });
      if (error.code === 'FST_REQ_FILE_TOO_LARGE' || error.statusCode === 413 || error.code === 'FILE_TOO_LARGE') {
        throw badRequest(`The file exceeds the ${config.MAX_UPLOAD_BYTES}-byte limit`, 'FILE_TOO_LARGE');
      }
      throw error;
    }
    if (part.file.truncated) {
      await cleanupStoredObject({ storage, key, request, reason: 'upload_truncated' });
      throw badRequest(`The file exceeds the ${config.MAX_UPLOAD_BYTES}-byte limit`, 'FILE_TOO_LARGE');
    }
    try {
      await getPool().query(
        `INSERT INTO files (id, owner_id, storage_driver, storage_key, name, mime_type, size)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [fileId, request.authUser.id, storage.driver, key, String(part.filename || 'file').slice(0, 255), mimeType, stored.size],
      );
    } catch (error) {
      await cleanupStoredObject({ storage, key, request, reason: 'file_metadata_insert_failed' });
      throw error;
    }
    const fileUrl = `/api/files/${fileId}`;
    return { file_id: fileId, file_url: fileUrl, name: part.filename, size: stored.size, mime_type: mimeType };
  });

  fastify.get('/api/files/:id', { preHandler: authenticate }, async (request, reply) => {
    const result = await getPool().query('SELECT * FROM files WHERE id = $1', [request.params.id]);
    const file = result.rows[0];
    if (!file) throw notFound('File not found', 'FILE_NOT_FOUND');
    if (
      file.owner_id !== request.authUser.id
      && request.authUser.role !== 'admin'
      && !(await canAccessLinkedFile(file, request.authUser))
    ) {
      throw forbidden('Permission denied', 'PERMISSION_DENIED');
    }
    // The signed URL leaves the application origin. The redirect itself must
    // never be cached or leak the file name through the Referer header.
    reply.header('cache-control', 'no-store, private');
    reply.header('referrer-policy', 'no-referrer');
    if (file.storage_driver === 's3') {
      const s3Storage = createS3Adapter();
      const url = await s3Storage.signedUrl({ key: file.storage_key });
      return reply.redirect(url, 302);
    }
    const localStorage = createLocalAdapter();
    reply.type(file.mime_type);
    reply.header('content-length', String(file.size));
    reply.header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    return reply.send(await localStorage.stream({ key: file.storage_key }));
  });
}
