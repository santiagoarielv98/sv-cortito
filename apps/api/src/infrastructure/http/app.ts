import { OpenAPIHono, z } from '@hono/zod-openapi';
import { Scalar } from '@scalar/hono-api-reference';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import type { Logger } from 'pino';
import type { CreateLink } from '../../application/create-link.ts';
import type { GetLinkStats } from '../../application/get-link-stats.ts';
import type { ListLinks } from '../../application/list-links.ts';
import type { ResolveLink } from '../../application/resolve-link.ts';
import { errorBody } from './errors.ts';
import { registerLinkRoutes } from './link-routes.ts';
import { registerRedirectRoute, type RateLimit } from './redirect-route.ts';
import { registerWebRoutes } from './web-routes.ts';

export type AppDependencies = {
  isDatabaseReachable: () => Promise<boolean>;
  createLink: CreateLink;
  resolveLink: ResolveLink;
  listLinks: ListLinks;
  getLinkStats: GetLinkStats;
  publicBaseUrl: URL;
  adminApiKey: string;
  logger: Logger;
  /** Carpeta con el build de apps/web. Sin ella, la API funciona sin interfaz (tests, desarrollo). */
  webDistDir?: string | null;
  /** Límite de visitas de la redirección `/:code`. Sin él, no hay límite (como en la v2). */
  rateLimit?: RateLimit | null;
};

export function createApp(deps: AppDependencies): OpenAPIHono {
  const app = new OpenAPIHono({
    // Validación en el borde: si el cuerpo no cumple el esquema, no llega al caso de uso.
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(errorBody('validation-error', z.prettifyError(result.error)), 400);
      }
      return undefined;
    },
  });

  app.use(secureHeaders());
  app.use(async (c, next) => {
    const startedAt = performance.now();
    await next();
    deps.logger.info(
      {
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        ms: Math.round(performance.now() - startedAt),
      },
      'request',
    );
  });

  app.onError((error, c) => {
    // Los middlewares de Hono (p. ej. bearerAuth) señalan respuestas esperadas lanzando HTTPException.
    if (error instanceof HTTPException) return error.getResponse();
    deps.logger.error({ err: error, path: c.req.path }, 'unhandled error');
    return c.json(errorBody('internal-error', 'Error inesperado.'), 500);
  });

  app.get('/health', async (c) => {
    if (!(await deps.isDatabaseReachable())) {
      return c.json({ status: 'unavailable', database: 'down' }, 503);
    }
    return c.json({ status: 'ok', database: 'up' }, 200);
  });

  registerLinkRoutes(app, deps);

  app.doc31('/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'cortito',
      version: '1.0.0',
      description:
        'Acortador de enlaces con analíticas. Crear, listar y ver estadísticas requiere la clave de administración.',
    },
  });
  app.get('/docs', Scalar({ url: '/openapi.json', pageTitle: 'cortito · API' }));

  if (deps.webDistDir) registerWebRoutes(app, deps.webDistDir);
  registerRedirectRoute(app, deps);

  return app;
}
