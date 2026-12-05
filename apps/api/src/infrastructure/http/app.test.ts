import { describe, expect, it } from 'vitest';
import { inMemoryLinkRepository } from '../../test-support/in-memory-link-repository.ts';
import { authHeaders, buildTestApp, TEST_ADMIN_KEY } from '../../test-support/test-app.ts';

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
    expect((await app.request('/api/links')).status).toBe(401);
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

  it('registra el clic con el dispositivo del User-Agent, la hora del reloj y sin país', async () => {
    const { app, create, links } = setup(['abc1234']);
    await create({ targetUrl: 'https://example.com/destino' });
    const android =
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

    await app.request('/abc1234', { headers: { 'User-Agent': android } });

    expect(links.recordedClicks()).toEqual([
      { code: 'abc1234', clickedAt: now, device: 'mobile', country: null },
    ]);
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

describe('documentación', () => {
  it('publica el OpenAPI con todas las rutas', async () => {
    const { app } = setup();

    const res = await app.request('/openapi.json');
    const doc = (await res.json()) as { paths: Record<string, Record<string, unknown>> };

    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(['/api/links', '/{code}']));
    expect(Object.keys(doc.paths['/api/links'] ?? {})).toEqual(expect.arrayContaining(['get', 'post']));
  });

  it('sirve la referencia de la API en /docs', async () => {
    const { app } = setup();
    const res = await app.request('/docs');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/html');
  });
});
