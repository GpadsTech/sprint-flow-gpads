import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool } from '../db/pool.js';
import { processEmailOutbox } from '../services/email.js';

async function main() {
  const result = await processEmailOutbox({ limit: 50 });
  if (!result.configured) {
    console.log('SMTP is not configured; no email messages were sent.');
  } else {
    console.log(`Email worker processed ${result.processed}; sent ${result.sent}; failed ${result.failed}.`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main()
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
