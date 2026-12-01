process.env.PORT ||= '3000';

const [{ default: config }, { buildApp }] = await Promise.all([
  import('./server/config.js'),
  import('./server/app.js'),
]);
const app = await buildApp();
await app.listen({ host: config.HOST, port: config.PORT });
