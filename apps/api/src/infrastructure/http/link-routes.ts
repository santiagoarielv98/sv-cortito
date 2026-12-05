import { createRoute, z, type OpenAPIHono } from '@hono/zod-openapi';
import { bearerAuth } from 'hono/bearer-auth';
import type { CreateLink, CreateLinkError } from '../../application/create-link.ts';
import type { GetLinkStats, GetLinkStatsError } from '../../application/get-link-stats.ts';
import type { ListLinks } from '../../application/list-links.ts';
import { DEVICE_TYPES } from '../../domain/click.ts';
import type { Link } from '../../domain/link.ts';
import { err } from '../../domain/result.ts';
import { parseShortCode } from '../../domain/short-code.ts';
import { ErrorSchema, errorBody } from './errors.ts';

const LinkSchema = z
  .object({
    code: z.string().openapi({ example: 'x7kA9b2' }),
    shortUrl: z.url().openapi({ example: 'https://cortito.dev/x7kA9b2' }),
    targetUrl: z.url().openapi({ example: 'https://example.com/una/ruta/muy/larga' }),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime().nullable(),
    clicks: z.number().int().nonnegative(),
  })
  .openapi('Link');

const CreateLinkBody = z
  .object({
    targetUrl: z.string().openapi({ example: 'https://example.com/una/ruta/muy/larga' }),
    alias: z.string().optional().openapi({
      description: 'Código personalizado: 3-32 letras, números, guion o guion bajo.',
      example: 'mi-evento',
    }),
    expiresAt: z.iso.datetime({ offset: true }).optional().openapi({
      description: 'A partir de esta fecha el enlace responde 410.',
      example: '2026-12-31T23:59:59Z',
    }),
  })
  .openapi('CreateLink');

// Cada error del caso de uso tiene su código HTTP y su mensaje: si se añade un error nuevo, TypeScript
// obliga a mapearlo aquí.
const createLinkErrors = {
  'invalid-url': { status: 400, message: 'La URL no es válida.' },
  'unsupported-protocol': { status: 400, message: 'Solo se admiten URL http o https.' },
  'url-too-long': { status: 400, message: 'La URL supera los 2048 caracteres.' },
  'self-referencing-url': {
    status: 400,
    message: 'La URL no puede apuntar a otro enlace corto de este mismo dominio.',
  },
  'expiry-not-in-future': { status: 400, message: 'La caducidad tiene que ser una fecha futura.' },
  'invalid-alias-format': {
    status: 400,
    message: 'El alias debe tener entre 3 y 32 caracteres: letras, números, guion o guion bajo.',
  },
  'reserved-alias': { status: 400, message: 'Ese alias está reservado.' },
  'alias-taken': { status: 409, message: 'Ese alias ya está en uso.' },
  'code-generation-failed': {
    status: 503,
    message: 'No se pudo generar un código libre. Inténtalo de nuevo.',
  },
} as const satisfies Record<CreateLinkError, { status: 400 | 409 | 503; message: string }>;

const LinkStatsSchema = z
  .object({
    code: z.string().openapi({ example: 'x7kA9b2' }),
    totalClicks: z.number().int().nonnegative().openapi({
      description:
        'El contador del enlace. Si la suma del desglose es menor, la diferencia son clics sin detalle (anteriores a la v2).',
    }),
    byCountry: z
      .array(
        z.object({
          country: z.string().length(2).nullable().openapi({
            description: 'ISO 3166-1 alfa-2; null si se desconoce.',
            example: 'AR',
          }),
          clicks: z.number().int().positive(),
        }),
      )
      .openapi({ description: 'De más a menos clics; en empate, por país, con el desconocido al final.' }),
    byDevice: z
      .array(z.object({ device: z.enum(DEVICE_TYPES), clicks: z.number().int().positive() }))
      .openapi({ description: 'De más a menos clics; en empate, por dispositivo.' }),
    byHour: z
      .array(z.object({ hour: z.number().int().min(0).max(23), clicks: z.number().int().nonnegative() }))
      .openapi({ description: 'Siempre 24 entradas, de 0 a 23, en UTC; las horas sin clics van con 0.' }),
  })
  .openapi('LinkStats');

// El código mal formado lo detecta el borde (no llega al caso de uso), pero se mapea igual.
type LinkStatsRouteError = GetLinkStatsError | 'invalid-code';

const linkStatsErrors = {
  'invalid-code': {
    status: 400,
    message: 'El código debe tener entre 1 y 32 caracteres: letras, números, guion o guion bajo.',
  },
  'not-found': { status: 404, message: 'Este enlace no existe.' },
} as const satisfies Record<LinkStatsRouteError, { status: 400 | 404; message: string }>;

const errorResponse = (description: string) => ({
  content: { 'application/json': { schema: ErrorSchema } },
  description,
});

const createLinkRoute = createRoute({
  method: 'post',
  path: '/api/links',
  tags: ['Enlaces'],
  summary: 'Crear un enlace corto',
  security: [{ bearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: CreateLinkBody } }, required: true } },
  responses: {
    201: { content: { 'application/json': { schema: LinkSchema } }, description: 'Enlace creado' },
    400: errorResponse('Datos inválidos (URL, alias o caducidad)'),
    401: errorResponse('Falta la clave de administración o no es válida'),
    409: errorResponse('El alias ya está en uso'),
    503: errorResponse('No se pudo generar un código libre'),
  },
});

const listLinksRoute = createRoute({
  method: 'get',
  path: '/api/links',
  tags: ['Enlaces'],
  summary: 'Listar los 100 enlaces más recientes con sus clics',
  security: [{ bearerAuth: [] }],
  responses: {
    200: {
      content: { 'application/json': { schema: z.object({ links: z.array(LinkSchema) }) } },
      description: 'Enlaces, del más reciente al más antiguo',
    },
    401: errorResponse('Falta la clave de administración o no es válida'),
  },
});

const linkStatsRoute = createRoute({
  method: 'get',
  path: '/api/links/{code}/stats',
  tags: ['Enlaces'],
  summary: 'Estadísticas de un enlace: clics por país, dispositivo y hora (UTC)',
  description: 'No depende de la caducidad: un enlace caducado conserva sus estadísticas.',
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({
      code: z.string().openapi({ param: { name: 'code', in: 'path' }, example: 'x7kA9b2' }),
    }),
  },
  responses: {
    200: { content: { 'application/json': { schema: LinkStatsSchema } }, description: 'Estadísticas' },
    400: errorResponse('El código está mal formado'),
    401: errorResponse('Falta la clave de administración o no es válida'),
    404: errorResponse('El enlace no existe'),
  },
});

type Dependencies = {
  createLink: CreateLink;
  listLinks: ListLinks;
  getLinkStats: GetLinkStats;
  publicBaseUrl: URL;
  adminApiKey: string;
};

export function registerLinkRoutes(app: OpenAPIHono, deps: Dependencies): void {
  const toResponse = (link: Link) => ({
    code: link.code,
    shortUrl: new URL(link.code, deps.publicBaseUrl).href,
    targetUrl: link.targetUrl,
    createdAt: link.createdAt.toISOString(),
    expiresAt: link.expiresAt?.toISOString() ?? null,
    clicks: link.clicks,
  });

  const unauthorized = errorBody('unauthorized', 'Falta la clave de administración o no es válida.');
  const requireAdminKey = bearerAuth({
    token: deps.adminApiKey,
    noAuthenticationHeader: { message: unauthorized },
    invalidAuthenticationHeader: { message: unauthorized },
    invalidToken: { message: unauthorized },
  });
  // Las dos: la ruta exacta (crear y listar) y todo lo que cuelga de ella (estadísticas).
  app.use('/api/links', requireAdminKey);
  app.use('/api/links/*', requireAdminKey);

  app.openAPIRegistry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    description: 'La clave de administración (`ADMIN_API_KEY`).',
  });

  app.openapi(createLinkRoute, async (c) => {
    const body = c.req.valid('json');
    const result = await deps.createLink({
      targetUrl: body.targetUrl,
      alias: body.alias,
      expiresAt: body.expiresAt === undefined ? undefined : new Date(body.expiresAt),
    });
    if (!result.ok) {
      const { status, message } = createLinkErrors[result.error];
      return c.json(errorBody(result.error, message), status);
    }
    const link = toResponse(result.value);
    return c.json(link, 201, { Location: link.shortUrl });
  });

  app.openapi(listLinksRoute, async (c) => {
    const links = await deps.listLinks();
    return c.json({ links: links.map(toResponse) }, 200);
  });

  app.openapi(linkStatsRoute, async (c) => {
    const code = parseShortCode(c.req.valid('param').code);
    const result = code === null ? err<LinkStatsRouteError>('invalid-code') : await deps.getLinkStats(code);
    if (!result.ok) {
      const { status, message } = linkStatsErrors[result.error];
      return c.json(errorBody(result.error, message), status);
    }
    return c.json(result.value, 200);
  });
}
