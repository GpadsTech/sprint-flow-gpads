import config from '../config.js';
import { closePool, getPool } from '../db/pool.js';
import { createLocalAdapter, createS3Adapter } from '../services/files.js';

async function main() {
  if (config.STORAGE_DRIVER !== 's3') {
    throw new Error('Set STORAGE_DRIVER=s3 and configure the destination bucket before migrating files');
  }

  const local = createLocalAdapter();
  const s3 = createS3Adapter();
  const pool = getPool();
  const { rows } = await pool.query(
    "SELECT id, storage_key, mime_type FROM files WHERE storage_driver = 'local' ORDER BY id",
  );

  let migrated = 0;
  for (const file of rows) {
    if (!(await local.exists({ key: file.storage_key }))) {
      throw new Error(`Local file is missing for record ${file.id}; no database rows were changed for this file`);
    }
    await s3.put({
      key: file.storage_key,
      body: await local.stream({ key: file.storage_key }),
      mimeType: file.mime_type,
    });
    if (!(await s3.exists({ key: file.storage_key }))) {
      throw new Error(`S3 verification failed for record ${file.id}; database metadata was not changed`);
    }
    const updated = await pool.query(
      "UPDATE files SET storage_driver = 's3' WHERE id = $1 AND storage_driver = 'local'",
      [file.id],
    );
    if (updated.rowCount !== 1) {
      throw new Error(`Could not update storage metadata for record ${file.id}`);
    }
    migrated += 1;
  }

  console.log(`Verified and migrated ${migrated} file records to S3. Local copies were retained.`);
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => closePool());
