import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import config from '../config.js';
import { closePool, getPool } from '../db/pool.js';
import { createLocalAdapter, createS3Adapter } from '../services/files.js';

const REPORT_PATH = resolve(config.rootDir, 'data', 'storage-s3-migration-report.json');

async function sha256OfStream(stream) {
  const hash = createHash('sha256');
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest('hex');
}

async function main() {
  if (config.STORAGE_DRIVER !== 's3') {
    throw new Error('Set STORAGE_DRIVER=s3 and configure the destination bucket before migrating files');
  }

  const local = createLocalAdapter();
  const s3 = createS3Adapter();
  const pool = getPool();
  const { rows } = await pool.query(
    "SELECT id, storage_key, mime_type, size, sha256 FROM files WHERE storage_driver = 'local' ORDER BY id",
  );

  const report = [];
  let migrated = 0;
  for (const file of rows) {
    const entry = { id: file.id, storage_key: file.storage_key, status: 'failed', detail: null };
    try {
      const localInfo = await local.head({ key: file.storage_key });
      if (!localInfo) {
        entry.detail = 'the local object is missing';
        report.push(entry);
        continue;
      }
      if (Number(file.size) !== localInfo.size) {
        entry.detail = `the local object has ${localInfo.size} bytes and the database records ${file.size}`;
        report.push(entry);
        continue;
      }
      if (file.sha256) {
        const localHash = await sha256OfStream(await local.stream({ key: file.storage_key }));
        if (localHash !== file.sha256) {
          entry.detail = 'the local object does not match the recorded sha256';
          report.push(entry);
          continue;
        }
      }

      await s3.put({
        key: file.storage_key,
        body: await local.stream({ key: file.storage_key }),
        mimeType: file.mime_type,
      });
      const remoteInfo = await s3.head({ key: file.storage_key });
      if (!remoteInfo) {
        entry.detail = 'the object was not found in the destination bucket';
        report.push(entry);
        continue;
      }
      if (remoteInfo.size !== localInfo.size) {
        entry.detail = `the stored object has ${remoteInfo.size} bytes and the source has ${localInfo.size}`;
        report.push(entry);
        continue;
      }

      const updated = await pool.query(
        "UPDATE files SET storage_driver = 's3' WHERE id = $1 AND storage_driver = 'local'",
        [file.id],
      );
      if (updated.rowCount !== 1) {
        entry.detail = 'the storage metadata could not be updated';
        report.push(entry);
        continue;
      }
      entry.status = 'migrated';
      entry.size = remoteInfo.size;
      migrated += 1;
    } catch (error) {
      entry.detail = error?.message || String(error);
    }
    report.push(entry);
  }

  await mkdir(dirname(REPORT_PATH), { recursive: true });
  await writeFile(REPORT_PATH, `${JSON.stringify({ migrated, files: report }, null, 2)}\n`, 'utf8');

  const failed = report.filter((entry) => entry.status !== 'migrated');
  console.log(`Verified and migrated ${migrated} file records to S3. Local copies were retained.`);
  console.log(`Report written to ${REPORT_PATH}`);
  if (failed.length) {
    console.error(`${failed.length} file(s) were not migrated:`);
    for (const entry of failed) console.error(`- ${entry.id}: ${entry.detail}`);
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => closePool());
