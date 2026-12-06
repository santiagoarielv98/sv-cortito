import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ShortCode } from '../../domain/short-code.ts';
import { inMemoryLinkRepository } from '../../test-support/in-memory-link-repository.ts';
import { authHeaders, buildTestApp, TEST_ADMIN_KEY } from '../../test-support/test-app.ts';
import type { RateLimit, RateLimiter } from './redirect-route.ts';

const now = new Date('2026-12-01T12:00:00.000Z');

function setup(codes: string[] = []) {
  const links = inMemoryLinkRepository();
  const app = buildTestApp({ links, now: () => now, codes });
  const create = (body: unknown) =>
    app.request('/api/links', { method: 'POST', headers: authHeaders, body: JSON.stringify(body) });
  return { app, links, create };
}

describe('GET /health', () => {
  it('responde 200 si la base de datos responde', async () => {
    const app = buildTestApp({ links: inMemoryLinkRepository() });
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', database: 'up' });
  });

  it('responde 503 si la base de datos no responde', async () => {
    const app = buildTestApp({
      links: inMemoryLinkRepository(),
      isDatabaseReachable: () => Promise.resolve(false),
    });
    const res = await app.request('/health');
    expect(res.status).toBe(503);
  });
});

describe('POST /api/links', () => {
  it('crea el enlace y devuelve la URL corta', async () => {
    const { create } = setup(['abc1234']);

    const res = await create({ targetUrl: 'https://example.com/ruta' });

    expect(res.status).toBe(201);
    expect(res.headers.get('Location')).toBe('https://cortito.test/abc1234');
    expect(await res.json()).toEqual({
      code: 'abc1234',
      shortUrl: 'https://cortito.test/abc1234',
      targetUrl: 'https://example.com/ruta',
      createdAt: '2026-12-01T12:00:00.000Z',
      expiresAt: null,
      clicks: 0,
    });
  });

  it('acepta alias y caducidad', async () => {
    const { create } = setup();

    const res = await create({
      targetUrl: 'https://example.com',
      alias: 'mi-evento',
      expiresAt: '2026-12-31T23:59:59+01:00',
    });

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ code: 'mi-evento', expiresAt: '2026-12-31T22:59:59.000Z' });
  });

  it('responde 409 si el alias ya existe', async () => {
    const { create } = setup();
    await create({ targetUrl: 'https://example.com', alias: 'mi-evento' });

    const res = await create({ targetUrl: 'https://otro.example', alias: 'mi-evento' });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: { code: 'alias-taken', message: 'Ese alias ya está en uso.' },
    });
  });

  it.each([
    [{ targetUrl: 'no-es-una-url' }, 'invalid-url'],
    [{ targetUrl: 'javascript:alert(1)' }, 'unsupported-protocol'],
    [{ targetUrl: 'https://cortito.test/abc' }, 'self-referencing-url'],
    [{ targetUrl: 'https://example.com', alias: 'a' }, 'invalid-alias-format'],
    [{ targetUrl: 'https://example.com', alias: 'docs' }, 'reserved-alias'],
    [{ targetUrl: 'https://example.com', expiresAt: '2026-01-01T00:00:00Z' }, 'expiry-not-in-future'],
    [{}, 'validation-error'],
    [{ targetUrl: 'https://example.com', expiresAt: 'mañana' }, 'validation-error'],
  ])('responde 400 a %o con %s', async (body, code) => {
    const { create, links } = setup();

    const res = await create(body);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code } });
    expect(links.all()).toHaveLength(0);
  });

  it('responde 401 sin clave o con una clave incorrecta', async () => {
    const { app } = setup();
    const body = JSON.stringify({ targetUrl: 'https://example.com' });
    const headers = { 'Content-Type': 'application/json' };

    const withoutKey = await app.request('/api/links', { method: 'POST', headers, body });
    const wrongKey = await app.request('/api/links', {
      method: 'POST',
      headers: { ...headers, Authorization: `Bearer ${TEST_ADMIN_KEY}x` },
      body,
    });

    expect(withoutKey.status).toBe(401);
    expect(wrongKey.status).toBe(401);
    expect(await wrongKey.json()).toMatchObject({ error: { code: 'unauthorized' } });
  });
});

describe('GET /api/links', () => {
  it('lista los enlaces con sus clics', async () => {
    const { app, create } = setup(['abc1234']);
    await create({ targetUrl: 'https://example.com' });
    await app.request('/abc1234');

    const res = await app.request('/api/links', { headers: authHeaders });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ links: [{ code: 'abc1234', clicks: 1 }] });
  });

  it('pide la clave', async () => {
    const { app } = setup();
    const wrongKey = { Authorization: `Bearer ${TEST_ADMIN_KEY}x` };

    expect((await app.request('/api/links')).status).toBe(401);
    expect((await app.request('/api/links', { headers: wrongKey })).status).toBe(401);
  });
});

describe('GET /api/links/{code}/stats', () => {
  const iPhone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
  const stats = (app: ReturnType<typeof setup>['app'], code: string) =>
    app.request(`/api/links/${code}/stats`, { headers: authHeaders });

  it('devuelve el total y los clics por país, dispositivo y hora UTC', async () => {
    const { app, create } = setup(['abc1234']);
    await create({ targetUrl: 'https://example.com' });
    await app.request('/abc1234', { headers: { 'User-Agent': iPhone } });
    await app.request('/abc1234', { headers: { 'User-Agent': iPhone } });

    const res = await stats(app, 'abc1234');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      code: 'abc1234',
      totalClicks: 2,
      byCountry: [{ country: null, clicks: 2 }],
      byDevice: [{ device: 'mobile', clicks: 2 }],
      // El reloj de las pruebas marca las 12:00 UTC.
      byHour: Array.from({ length: 24 }, (_, hour) => ({ hour, clicks: hour === 12 ? 2 : 0 })),
    });
  });

  it('ordena de más a menos clics, en empate por clave y con el país desconocido al final', async () => {
    const { app, create, links } = setup(['abc1234']);
    await create({ targetUrl: 'https://example.com' });
    const code = 'abc1234' as ShortCode;
    for (const country of [null, 'UY', 'AR', 'ES', 'ES']) {
      await links.recordClicks([{ eventId: randomUUID(), code, clickedAt: now, device: 'desktop', country }]);
    }

    const res = await stats(app, 'abc1234');

    expect(await res.json()).toMatchObject({
      byCountry: [
        { country: 'ES', clicks: 2 },
        { country: 'AR', clicks: 1 },
        { country: 'UY', clicks: 1 },
        { country: null, clicks: 1 },
      ],
    });
  });

  it('da las estadísticas de un enlace caducado', async () => {
    let current = now;
    const links = inMemoryLinkRepository();
    const app = buildTestApp({ links, now: () => current, codes: ['abc1234'] });
    await app.request('/api/links', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ targetUrl: 'https://example.com', expiresAt: '2026-12-02T00:00:00Z' }),
    });
    await app.request('/abc1234');
    current = new Date('2026-12-03T00:00:00Z');

    const res = await stats(app, 'abc1234');

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ code: 'abc1234', totalClicks: 1 });
  });

  it('responde 404 si el enlace no existe', async () => {
    const { app } = setup();

    const res = await stats(app, 'nada123');

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'not-found' } });
  });

  it('responde 400 si el código está mal formado', async () => {
    const { app } = setup();

    const res = await stats(app, 'no.vale');

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'invalid-code' } });
  });

  it('pide la clave', async () => {
    const { app, create } = setup(['abc1234']);
    await create({ targetUrl: 'https://example.com' });

    const withoutKey = await app.request('/api/links/abc1234/stats');
    const wrongKey = await app.request('/api/links/abc1234/stats', {
      headers: { Authorization: `Bearer ${TEST_ADMIN_KEY}x` },
    });

    expect(withoutKey.status).toBe(401);
    expect(wrongKey.status).toBe(401);
    expect(await wrongKey.json()).toMatchObject({ error: { code: 'unauthorized' } });
  });
});

describe('GET /:code', () => {
  it('redirige con 302, sin caché, y cuenta el clic', async () => {
    const { app, create, links } = setup(['abc1234']);
    await create({ targetUrl: 'https://example.com/destino' });

    const res = await app.request('/abc1234');

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('https://example.com/destino');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(links.all()[0]?.clicks).toBe(1);
  });

  it('registra el clic con un id de evento, el dispositivo del User-Agent, la hora del reloj y sin país', async () => {
    const { app, create, links } = setup(['abc1234']);
    await create({ targetUrl: 'https://example.com/destino' });
    const android =
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

    await app.request('/abc1234', { headers: { 'User-Agent': android } });

    const recorded = links.recordedClicks();
    expect(recorded).toMatchObject([{ code: 'abc1234', clickedAt: now, device: 'mobile', country: null }]);
    // main.ts y la app de pruebas usan crypto.randomUUID: un UUID versión 4.
    expect(recorded[0]?.eventId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('responde 404 en HTML si no existe', async () => {
    const { app } = setup();

    const res = await app.request('/nada123');

    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Type')).toContain('text/html');
    expect(await res.text()).toContain('Este enlace no existe');
  });

  it('responde 404 a rutas que no pueden ser un código', async () => {
    const { app } = setup();
    expect((await app.request('/favicon.ico')).status).toBe(404);
  });

  it('responde 410 si caducó', async () => {
    let current = now;
    const links = inMemoryLinkRepository();
    const app = buildTestApp({ links, now: () => current, codes: ['abc1234'] });
    await app.request('/api/links', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ targetUrl: 'https://example.com', expiresAt: '2026-12-02T00:00:00Z' }),
    });
    current = new Date('2026-12-02T00:00:00Z');

    const res = await app.request('/abc1234');

    expect(res.status).toBe(410);
    expect(await res.text()).toContain('Este enlace caducó');
    expect(links.all()[0]?.clicks).toBe(0);
  });
});

describe('límite de visitas en GET /:code', () => {
  const RETRY_AFTER_SECONDS = 42;

  /** Deja pasar las primeras `allowed` visitas de cada cliente y rechaza las demás. */
  function limiterAllowing(allowed: number): RateLimiter {
    const visits = new Map<string, number>();
    return (clientId) => {
      const count = (visits.get(clientId) ?? 0) + 1;
      visits.set(clientId, count);
      return Promise.resolve(
        count <= allowed ? { isAllowed: true } : { isAllowed: false, retryAfterSeconds: RETRY_AFTER_SECONDS },
      );
    };
  }

  // En producción es la IP del socket; aquí, una cabecera que controla el test.
  const identifyClient: RateLimit['identifyClient'] = (c) => c.req.header('X-Test-Client');
  const asClient = (client: string) => ({ headers: { 'X-Test-Client': client } });

  function setupLimited(limiter: RateLimiter) {
    const links = inMemoryLinkRepository();
    const app = buildTestApp({
      links,
      now: () => now,
      codes: ['abc1234'],
      rateLimit: { limiter, identifyClient },
    });
    const create = () =>
      app.request('/api/links', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ targetUrl: 'https://example.com/destino' }),
      });
    return { app, links, create };
  }

  it('la visita que supera el límite recibe 429 con Retry-After y una página en español, sin contar el clic', async () => {
    const { app, links, create } = setupLimited(limiterAllowing(2));
    await create();

    const allowed = [
      await app.request('/abc1234', asClient('a')),
      await app.request('/abc1234', asClient('a')),
    ];
    const rejected = await app.request('/abc1234', asClient('a'));

    expect(allowed.map((res) => res.status)).toEqual([302, 302]);
    expect(rejected.status).toBe(429);
    expect(rejected.headers.get('Retry-After')).toBe('42');
    expect(rejected.headers.get('Content-Type')).toContain('text/html');
    const page = await rejected.text();
    expect(page).toContain('lang="es"');
    expect(page).toContain('Demasiadas visitas');
    expect(page).toContain('42 segundos');
    expect(links.all()[0]?.clicks).toBe(2);
    expect(links.recordedClicks()).toHaveLength(2);
  });

  it('un código mal formado también cuenta para el límite', async () => {
    const { app, create } = setupLimited(limiterAllowing(1));
    await create();

    expect((await app.request('/no.vale', asClient('a'))).status).toBe(404);
    expect((await app.request('/abc1234', asClient('a'))).status).toBe(429);
  });

  it('cada cliente tiene su propio límite', async () => {
    const { app, create } = setupLimited(limiterAllowing(1));
    await create();

    expect((await app.request('/abc1234', asClient('a'))).status).toBe(302);
    expect((await app.request('/abc1234', asClient('a'))).status).toBe(429);
    expect((await app.request('/abc1234', asClient('b'))).status).toBe(302);
  });

  it('si no se puede identificar al cliente, la visita pasa sin consultar el límite', async () => {
    const { app, create } = setupLimited(limiterAllowing(0));
    await create();

    expect((await app.request('/abc1234')).status).toBe(302);
  });

  it('/health, /docs, /openapi.json y /api/links nunca responden 429, aunque el límite lo rechace todo', async () => {
    const { app, create } = setupLimited(limiterAllowing(0));

    expect((await create()).status).toBe(201);
    for (const path of ['/health', '/docs', '/openapi.json']) {
      expect((await app.request(path, asClient('a'))).status).toBe(200);
    }
    const list = await app.request('/api/links', { headers: { ...authHeaders, 'X-Test-Client': 'a' } });
    expect(list.status).toBe(200);
    expect((await app.request('/abc1234', asClient('a'))).status).toBe(429);
  });

  it('documenta el 429 de la redirección en el OpenAPI', async () => {
    const { app } = setup();

    const doc = (await (await app.request('/openapi.json')).json()) as {
      paths: Record<string, { get?: { responses: Record<string, unknown> } }>;
    };

    expect(Object.keys(doc.paths['/{code}']?.get?.responses ?? {})).toEqual(['302', '404', '410', '429']);
  });
});

describe('documentación', () => {
  it('publica el OpenAPI con todas las rutas', async () => {
    const { app } = setup();

    const res = await app.request('/openapi.json');
    const doc = (await res.json()) as { paths: Record<string, Record<string, unknown>> };

    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(['/api/links', '/api/links/{code}/stats', '/{code}']),
    );
    expect(Object.keys(doc.paths['/api/links'] ?? {})).toEqual(expect.arrayContaining(['get', 'post']));
  });

  it('documenta la respuesta y los errores de las estadísticas', async () => {
    const { app } = setup();

    const res = await app.request('/openapi.json');
    const doc = (await res.json()) as {
      paths: Record<string, { get?: { responses: Record<string, unknown> } }>;
    };

    expect(Object.keys(doc.paths['/api/links/{code}/stats']?.get?.responses ?? {})).toEqual([
      '200',
      '400',
      '401',
      '404',
    ]);
  });

  it('sirve la referencia de la API en /docs', async () => {
    const { app } = setup();
    const res = await app.request('/docs');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/html');
  });
});
