import { serveStatic } from '@hono/node-server/serve-static';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { MiddlewareHandler } from 'hono';

function cacheControl(value: string): MiddlewareHandler {
  return async (c, next) => {
    await next();
    if (c.res.status === 200) c.header('Cache-Control', value);
  };
}

/** Sirve el build de apps/web: la página en `/` y sus archivos en `/assets/*` (alias reservado). */
export function registerWebRoutes(app: OpenAPIHono, webDistDir: string): void {
  // Vite pone un hash en el nombre de cada archivo: si cambia el contenido, cambia la URL.
  app.use(
    '/assets/*',
    cacheControl('public, max-age=31536000, immutable'),
    serveStatic({ root: webDistDir }),
  );
  app.get('/', cacheControl('no-cache'), serveStatic({ root: webDistDir, path: 'index.html' }));
}
