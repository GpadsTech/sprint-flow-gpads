import { existsSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import fastifyStatic from '@fastify/static';

function isSpaRoute(pathname) {
  if (!pathname || pathname === '/') return false;
  if (pathname === '/api' || pathname.startsWith('/api/')) return false;
  if (pathname === '/health' || pathname.startsWith('/health/')) return false;
  return !extname(pathname);
}

export async function registerStaticFrontend(app, { root = resolve(process.cwd(), 'dist') } = {}) {
  const staticRoot = resolve(root);
  if (!existsSync(staticRoot)) {
    throw new Error(`Frontend build directory does not exist: ${staticRoot}`);
  }

  await app.register(fastifyStatic, {
    root: staticRoot,
    prefix: '/',
    wildcard: false,
    index: ['index.html'],
    dotfiles: 'deny',
    etag: true,
    immutable: true,
    maxAge: '1y',
    setHeaders(response, pathName) {
      const normalized = String(pathName || '').replaceAll('\\', '/');
      if (normalized === '/index.html' || normalized.endsWith('/index.html')) {
        response.header('cache-control', 'no-store');
        return;
      }
      if (normalized.endsWith('.html')) {
        response.header('cache-control', 'no-cache');
        return;
      }
      response.header('cache-control', 'public, max-age=31536000, immutable');
    },
  });

  app.get('/*', async (request, reply) => {
    const pathname = request.raw.url?.split('?')[0] || '/';
    if (!isSpaRoute(pathname)) return reply.callNotFound();
    if (!String(request.headers.accept || '').includes('text/html')) return reply.callNotFound();
    return reply
      .header('cache-control', 'no-store')
      .type('text/html; charset=utf-8')
      .sendFile('index.html');
  });
}
