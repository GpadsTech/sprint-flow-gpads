import config from './config.js';
import { buildApp } from './app.js';

async function main() {
  const app = await buildApp();
  const shutdown = async (signal) => {
    app.log.info({ signal }, 'Shutting down');
    await app.close();
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  await app.listen({ host: config.HOST, port: config.PORT });
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
