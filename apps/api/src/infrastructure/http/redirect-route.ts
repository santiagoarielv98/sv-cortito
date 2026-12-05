import { z, type OpenAPIHono } from '@hono/zod-openapi';
import type { ResolveLink } from '../../application/resolve-link.ts';
import { parseShortCode } from '../../domain/short-code.ts';
import { expiredPage, notFoundPage } from './pages.ts';

const htmlPage = (description: string) => ({
  content: { 'text/html': { schema: z.string() } },
  description,
});

// Va la última: `/:code` encaja con cualquier ruta de un segmento y taparía las demás.
export function registerRedirectRoute(app: OpenAPIHono, deps: { resolveLink: ResolveLink }): void {
  app.get('/:code', async (c) => {
    const code = parseShortCode(c.req.param('code'));
    if (code === null) return c.html(notFoundPage, 404);

    // País desconocido en la v2: no hay una fuente fiable sin tratar la IP (spec v2, #21).
    const result = await deps.resolveLink(code, {
      userAgent: c.req.header('User-Agent') ?? null,
      country: null,
    });
    if (!result.ok) {
      return result.error === 'expired' ? c.html(expiredPage, 410) : c.html(notFoundPage, 404);
    }
    // ADR 0002: 302 y sin caché, para que cada visita pase por aquí y se cuente.
    c.header('Cache-Control', 'no-store');
    return c.redirect(result.value, 302);
  });

  // La ruta es un handler normal (devuelve HTML o una redirección); se documenta a mano.
  app.openAPIRegistry.registerPath({
    method: 'get',
    path: '/{code}',
    tags: ['Redirección'],
    summary: 'Seguir un enlace corto (cuenta el clic)',
    request: { params: z.object({ code: z.string().openapi({ example: 'x7kA9b2' }) }) },
    responses: {
      302: {
        description: 'Redirección al destino, sin caché',
        headers: { Location: { schema: { type: 'string' } } },
      },
      404: htmlPage('El enlace no existe'),
      410: htmlPage('El enlace caducó'),
    },
  });
}
