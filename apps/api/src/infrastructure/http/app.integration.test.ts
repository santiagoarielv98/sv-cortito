import { randomUUID } from 'node:crypto';
import { count, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { DeviceType } from '../../domain/click.ts';
import type { ShortCode } from '../../domain/short-code.ts';
import { connectTestDatabase, testDatabaseUrl } from '../../test-support/database.ts';
import { authHeaders, buildTestApp } from '../../test-support/test-app.ts';
import { createPool, isDatabaseReachable } from '../database/pool.ts';
import { postgresLinkRepository } from '../database/postgres-link-repository.ts';
import { clicks } from '../database/schema.ts';

const { pool, db, truncate } = connectTestDatabase();
// Puerto 1: nadie escucha ahí, así que la conexión falla de verdad.
const deadPool = createPool('postgres://cortito:cortito@localhost:1/cortito');

beforeEach(truncate);
afterAll(() => Promise.all([pool.end(), deadPool.end()]));

const statsCode = 'stats01' as ShortCode;

/** Un enlace con 2 clics de la v1 (contador sin fila) y 5 clics con detalle conocido. */
async function seedStatsLink() {
  const repository = postgresLinkRepository(db);
  await repository.insert({
    code: statsCode,
    targetUrl: 'https://example.com/',
    createdAt: new Date('2026-11-01T00:00:00Z'),
    expiresAt: null,
    clicks: 2,
  });
  const clicksToRecord: [string, DeviceType, string | null][] = [
    // 01:30 UTC son las 22:30 del día anterior en Buenos Aires (UTC-3).
    ['2026-12-01T01:30:00Z', 'mobile', 'AR'],
    ['2026-12-01T01:59:59Z', 'desktop', 'AR'],
    ['2026-12-02T01:00:00Z', 'mobile', 'ES'],
    ['2026-12-02T23:00:00Z', 'tablet', null],
    ['2026-12-03T12:00:00Z', 'mobile', 'UY'],
  ];
  for (const [clickedAt, device, country] of clicksToRecord) {
    await repository.recordClicks([
      { eventId: randomUUID(), code: statsCode, clickedAt: new Date(clickedAt), device, country },
    ]);
  }
}

const expectedStats = {
  code: 'stats01',
  totalClicks: 7,
  byCountry: [
    { country: 'AR', clicks: 2 },
    { country: 'ES', clicks: 1 },
    { country: 'UY', clicks: 1 },
    { country: null, clicks: 1 },
  ],
  byDevice: [
    { device: 'mobile', clicks: 3 },
    { device: 'desktop', clicks: 1 },
    { device: 'tablet', clicks: 1 },
  ],
  byHour: Array.from({ length: 24 }, (_, hour) => ({
    hour,
    clicks: ({ 1: 3, 12: 1, 23: 1 } as Record<number, number>)[hour] ?? 0,
  })),
};

describe('API contra Postgres real', () => {
  const app = buildTestApp({
    links: postgresLinkRepository(db),
    isDatabaseReachable: () => isDatabaseReachable(pool),
  });

  it('crea, redirige y cuenta los clics', async () => {
    const created = await app.request('/api/links', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ targetUrl: 'https://example.com/destino', alias: 'flujo' }),
    });
    expect(created.status).toBe(201);

    for (let i = 0; i < 3; i++) {
      const res = await app.request('/flujo');
      expect(res.status).toBe(302);
      expect(res.headers.get('Location')).toBe('https://example.com/destino');
    }

    const list = await app.request('/api/links', { headers: authHeaders });
    expect(await list.json()).toMatchObject({ links: [{ code: 'flujo', clicks: 3 }] });
  });

  it('100 redirecciones simultáneas: contador 100 y 100 filas de clic', async () => {
    await app.request('/api/links', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ targetUrl: 'https://example.com/', alias: 'popular' }),
    });

    const responses = await Promise.all(Array.from({ length: 100 }, async () => app.request('/popular')));

    expect(responses.every((res) => res.status === 302)).toBe(true);
    const list = await app.request('/api/links', { headers: authHeaders });
    expect(await list.json()).toMatchObject({ links: [{ code: 'popular', clicks: 100 }] });
    const [rows] = await db.select({ total: count() }).from(clicks).where(eq(clicks.linkCode, 'popular'));
    expect(rows?.total).toBe(100);
  });

  it('las estadísticas devuelven exactamente los clics guardados, en horas UTC', async () => {
    await seedStatsLink();

    const res = await app.request('/api/links/stats01/stats', { headers: authHeaders });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(expectedStats);
  });

  it('byHour no cambia con otra zona horaria de sesión', async () => {
    // Una sola conexión: SET TIME ZONE es de la sesión y así todas las consultas la comparten.
    const argentina = new pg.Client({ connectionString: testDatabaseUrl });
    await argentina.connect();
    try {
      await argentina.query("set time zone 'America/Argentina/Buenos_Aires'");
      // Comprueba que la sesión de verdad está en otra zona: si no, el test no probaría nada.
      const { rows } = await argentina.query<{ TimeZone: string }>('show time zone');
      expect(rows[0]?.TimeZone).toBe('America/Argentina/Buenos_Aires');
      const argentinaApp = buildTestApp({ links: postgresLinkRepository(drizzle(argentina)) });
      await seedStatsLink();

      const res = await argentinaApp.request('/api/links/stats01/stats', { headers: authHeaders });

      expect(await res.json()).toEqual(expectedStats);
    } finally {
      await argentina.end();
    }
  });

  it('/health responde 200 con la base de datos levantada', async () => {
    expect((await app.request('/health')).status).toBe(200);
  });

  it('/health responde 503 si no puede conectar', async () => {
    const appWithoutDatabase = buildTestApp({
      links: postgresLinkRepository(db),
      isDatabaseReachable: () => isDatabaseReachable(deadPool),
    });
    expect((await appWithoutDatabase.request('/health')).status).toBe(503);
  });
});
