import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import config from '../config.js';

function safeFilename(name) {
  const cleaned = String(name || 'file').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 180);
  return cleaned || 'file';
}

function localStoragePath(root, key) {
  const target = resolve(root, key);
  const targetRelative = relative(root, target);
  if (!targetRelative || targetRelative.startsWith('..') || isAbsolute(targetRelative)) {
    throw new Error('Invalid storage key');
  }
  return target;
}

export function createLocalAdapter({ root = config.LOCAL_STORAGE_PATH } = {}) {
  const storageRoot = resolve(root);
  return {
    driver: 'local',
    async put({ key, body }) {
      const target = localStoragePath(storageRoot, key);
      await mkdir(dirname(target), { recursive: true });
      // The upload is streamed to disk instead of being buffered in memory.
      // The `wx` flag keeps the exclusive-create guarantee of the previous
      // implementation, so an existing key is never overwritten.
      let size = 0;
      await pipeline(
        body,
        async function* countChunks(source) {
          for await (const chunk of source) {
            size += chunk.length;
            yield chunk;
          }
        },
        createWriteStream(target, { flags: 'wx' }),
      );
      return { key, size };
    },
    async exists({ key }) {
      try {
        const info = await stat(localStoragePath(storageRoot, key));
        return info.isFile();
      } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    },
    async head({ key }) {
      try {
        const info = await stat(localStoragePath(storageRoot, key));
        if (!info.isFile()) return null;
        return { size: info.size };
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    async delete({ key }) {
      await rm(localStoragePath(storageRoot, key), { force: true });
    },
    async stream({ key }) {
      return createReadStream(localStoragePath(storageRoot, key));
    },
  };
}

export function createS3Adapter() {
  const client = new S3Client({
    region: config.S3_REGION,
    endpoint: config.S3_ENDPOINT,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    credentials: config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY
      ? { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY }
      : undefined,
  });
  return {
    driver: 's3',
    async put({ key, body, mimeType }) {
      // The body is kept in memory because the S3 request needs a known
      // content length. The multipart limit already caps it at
      // MAX_UPLOAD_BYTES, and the check below repeats that bound.
      const chunks = [];
      let size = 0;
      for await (const chunk of body) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > config.MAX_UPLOAD_BYTES) {
          const error = new Error('The uploaded file exceeds the configured limit');
          error.code = 'FILE_TOO_LARGE';
          throw error;
        }
        chunks.push(buffer);
      }
      const buffer = Buffer.concat(chunks);
      await client.send(new PutObjectCommand({
        Bucket: config.S3_BUCKET,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
        ServerSideEncryption: 'AES256',
      }));
      return { key, size: buffer.length };
    },
    async exists({ key }) {
      try {
        await client.send(new HeadObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
        return true;
      } catch (error) {
        if (error?.$metadata?.httpStatusCode === 404 || error?.name === 'NotFound' || error?.name === 'NoSuchKey') {
          return false;
        }
        throw error;
      }
    },
    async head({ key }) {
      try {
        const result = await client.send(new HeadObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
        return { size: Number(result.ContentLength ?? 0) };
      } catch (error) {
        if (error?.$metadata?.httpStatusCode === 404 || error?.name === 'NotFound' || error?.name === 'NoSuchKey') {
          return null;
        }
        throw error;
      }
    },
    async delete({ key }) {
      const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
      await client.send(new DeleteObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
    },
    async signedUrl({ key }) {
      return getSignedUrl(
        client,
        new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key }),
        { expiresIn: config.S3_SIGNED_URL_SECONDS },
      );
    },
  };
}

export function createStorageAdapter() {
  return config.STORAGE_DRIVER === 's3' ? createS3Adapter() : createLocalAdapter();
}

export function storageKeyFor(fileId, originalName) {
  return `files/${fileId}/${safeFilename(originalName)}`;
}
