import { z, type OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { ResolveLink } from '../../application/resolve-link.ts';
import { parseShortCode } from '../../domain/short-code.ts';
import { expiredPage, notFoundPage, tooManyRequestsPage } from './pages.ts';

export type RateLimitDecision = { isAllowed: true } | { isAllowed: false; retryAfterSeconds: number };
/** Cuenta una visita del cliente y dice si pasa. Si no puede contar (Redis caído), la deja pasar. */
export type RateLimiter = (clientId: string) => Promise<RateLimitDecision>;
export type RateLimit = {
  limiter: RateLimiter;
  /** Quién visita (en producción, la IP del socket). `undefined` si no se sabe: la visita pasa. */
  identifyClient: (c: Context) => string | undefined;
};

const htmlPage = (description: string) => ({
  content: { 'text/html': { schema: z.string() } },
  description,
});

// Va la última: `/:code` encaja con cualquier ruta de un segmento y taparía las demás.
export function registerRedirectRoute(
  app: OpenAPIHono,
  deps: { resolveLink: ResolveLink; rateLimit?: RateLimit | null },
): void {
  const { rateLimit } = deps;

  app.get('/:code', async (c) => {
    // Antes de validar el código: recorrer códigos al azar también es abuso y debe contar.
    // Aquí y no con `app.use('/:code')`, que también encajaría con `/health` y `/docs`.
    const clientId = rateLimit?.identifyClient(c);
    if (rateLimit && clientId !== undefined) {
      const decision = await rateLimit.limiter(clientId);
      if (!decision.isAllowed) {
        c.header('Retry-After', String(decision.retryAfterSeconds));
        return c.html(tooManyRequestsPage(decision.retryAfterSeconds), 429);
      }
    }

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
      429: {
        ...htmlPage(
          'Demasiadas visitas del mismo cliente en la ventana de 60 s (solo si el límite está activo). ' +
            'No se cuenta el clic.',
        ),
        headers: {
          'Retry-After': {
            description: 'Segundos que faltan para que empiece la siguiente ventana',
            schema: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
  });
}
