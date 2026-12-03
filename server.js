// Entrypoint da Vercel.
//
// O preset Fastify da Vercel procura um arquivo de entrada entre
// app|index|server(.js|.cjs|.mjs|.ts|.cts|.mts) e exige que ele importe
// `fastify` diretamente. Por isso o import é feito aqui e a fábrica é
// repassada para `buildApp`, que monta a aplicação completa.
import Fastify from 'fastify';

process.env.PORT ||= '3000';

const [{ default: config }, { buildApp }] = await Promise.all([
  import('./server/config.js'),
  import('./server/app.js'),
]);

const app = await buildApp({ fastifyFactory: Fastify });
await app.listen({ host: config.HOST, port: config.PORT });
