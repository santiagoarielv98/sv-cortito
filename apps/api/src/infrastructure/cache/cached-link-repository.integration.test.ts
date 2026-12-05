import { setTimeout as sleep } from 'node:timers/promises';
import { count, eq } from 'drizzle-orm';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Link } from '../../domain/link.ts';
import type { ShortCode } from '../../domain/short-code.ts';
import { connectTestDatabase } from '../../test-support/database.ts';
import { startFreezableProxy } from '../../test-support/freezable-proxy.ts';
import { connectTestRedis, testRedisUrl } from '../../test-support/redis.ts';
import { buildTestApp } from '../../test-support/test-app.ts';
import { postgresLinkRepository } from '../database/postgres-link-repository.ts';
import { clicks } from '../database/schema.ts';
import { cachedLinkRepository } from './cached-link-repository.ts';

const TTL_SECONDS = 300;

const { pool, db, truncate } = connectTestDatabase();
const { redis, connect, flush, close } = connectTestRedis();
const postgresLinks = postgresLinkRepository(db);
const cachedLinks = cachedLinkRepository({
  links: postgresLinks,
  redis,
  ttlSeconds: TTL_SECONDS,
  logger: pino({ level: 'silent' }),
});

function aLink(code: string, overrides: Partial<Link> = {}): Link {
  return {
    code: code as ShortCode,
    targetUrl: 'https://example.com/',
    createdAt: new Date('2026-12-01T12:00:00.000Z'),
    expiresAt: null,
    clicks: 0,
    ...overrides,
  };
}

/** La escritura en caché no se espera: se sondea la clave un momento antes de comprobarla. */
async function waitForKey(key: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if ((await redis.exists(key)) === 1) return;
    await sleep(10);
  }
  throw new Error(`${key} no llegó a Redis`);
}

beforeAll(connect);
beforeEach(async () => {
  await truncate();
  await flush();
});
afterAll(async () => {
  close();
  await pool.end();
});

describe('cachedLinkRepository', () => {
  it('tras la primera búsqueda el enlace queda en Redis con TTL y la segunda no va a Postgres', async () => {
    const link = aLink('cacheado', { expiresAt: new Date('2027-01-01T00:00:00.000Z') });
    await postgresLinks.insert(link);

    expect(await cachedLinks.findByCode(link.code)).toEqual(link);
    await waitForKey('link:cacheado');
    const ttl = await redis.ttl('link:cacheado');
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(TTL_SECONDS);

    // Sin la fila en Postgres, solo puede salir de Redis.
    await truncate();
    expect(await cachedLinks.findByCode(link.code)).toEqual(link);
  });

  it('un código inexistente no deja nada en Redis y un enlace creado después funciona al momento', async () => {
    expect(await cachedLinks.findByCode('tardio' as ShortCode)).toBeNull();
    expect(await redis.dbSize()).toBe(0);

    const link = aLink('tardio');
    await postgresLinks.insert(link);

    expect(await cachedLinks.findByCode(link.code)).toEqual(link);
  });

  it('un valor de Redis que no es un enlace válido se ignora, se avisa y se lee de Postgres', async () => {
    const warnings: string[] = [];
    const links = cachedLinkRepository({
      links: postgresLinks,
      redis,
      ttlSeconds: TTL_SECONDS,
      logger: pino({ level: 'warn' }, { write: (line: string) => warnings.push(line) }),
    });
    const link = aLink('roto01');
    await postgresLinks.insert(link);
    for (const corrupt of ['no es json', JSON.stringify({ ...link, expiresAt: 'mañana' })]) {
      await redis.set('link:roto01', corrupt);

      expect(await links.findByCode(link.code)).toEqual(link);
    }
    expect(warnings).toHaveLength(2);
    expect(warnings.every((line) => line.includes('invalid link in cache'))).toBe(true);
  });
});

describe('redirección con la caché', () => {
  it('un enlace caducado en caché responde 410 a su hora', async () => {
    const expiresAt = new Date('2026-12-10T00:00:00.000Z');
    await postgresLinks.insert(aLink('caduca', { expiresAt }));
    let now = new Date('2026-12-09T23:59:00.000Z');
    const app = buildTestApp({ links: cachedLinks, now: () => now });

    const before = await app.request('/caduca');
    expect(before.status).toBe(302);
    expect(before.headers.get('Cache-Control')).toBe('no-store');
    await waitForKey('link:caduca');
    const fromCache = await cachedLinks.findByCode('caduca' as ShortCode);
    expect(fromCache?.expiresAt).toBeInstanceOf(Date);
    expect(fromCache?.expiresAt).toEqual(expiresAt);

    now = new Date('2026-12-10T00:00:01.000Z');
    expect((await app.request('/caduca')).status).toBe(410);
  });

  it('un código inexistente sigue respondiendo 404', async () => {
    const app = buildTestApp({ links: cachedLinks });

    expect((await app.request('/noexiste')).status).toBe(404);
  });

  it('100 redirecciones simultáneas con caché: contador 100 y 100 filas de clic', async () => {
    await postgresLinks.insert(aLink('popular'));
    const app = buildTestApp({ links: cachedLinks });
    // Una primera búsqueda deja el enlace en Redis: las 100 visitas lo leen de la caché.
    await cachedLinks.findByCode('popular' as ShortCode);
    await waitForKey('link:popular');

    const responses = await Promise.all(Array.from({ length: 100 }, async () => app.request('/popular')));

    expect(responses.every((res) => res.status === 302)).toBe(true);
    expect((await postgresLinks.findByCode('popular' as ShortCode))?.clicks).toBe(100);
    const [rows] = await db.select({ total: count() }).from(clicks).where(eq(clicks.linkCode, 'popular'));
    expect(rows?.total).toBe(100);
  });

  it('con Redis caído la redirección responde 302 y cuenta el clic sin quedarse esperando', async () => {
    // Puerto 1: nadie escucha ahí, así que la conexión falla de verdad (como deadPool en la app).
    const dead = connectTestRedis('redis://localhost:1');
    // Como en main.ts: se conecta en segundo plano, sin esperar.
    dead.connect().catch(() => undefined);
    try {
      const links = cachedLinkRepository({
        links: postgresLinks,
        redis: dead.redis,
        ttlSeconds: TTL_SECONDS,
        logger: pino({ level: 'silent' }),
      });
      await postgresLinks.insert(aLink('sinredis'));
      const app = buildTestApp({ links });

      const startedAt = performance.now();
      const res = await app.request('/sinredis');
      const elapsedMs = performance.now() - startedAt;

      expect(res.status).toBe(302);
      expect(elapsedMs).toBeLessThan(500);
      expect((await postgresLinks.findByCode('sinredis' as ShortCode))?.clicks).toBe(1);
      expect((await app.request('/health')).status).toBe(200);
    } finally {
      dead.close();
    }
  });

  it('con Redis conectado pero colgado la redirección responde 302 y cuenta el clic sin quedarse esperando', async () => {
    const target = new URL(testRedisUrl);
    const proxy = await startFreezableProxy({ host: target.hostname, port: Number(target.port) });
    const hung = connectTestRedis(proxy.url);
    try {
      await hung.connect();
      const links = cachedLinkRepository({
        links: postgresLinks,
        redis: hung.redis,
        ttlSeconds: TTL_SECONDS,
        logger: pino({ level: 'silent' }),
      });
      await postgresLinks.insert(aLink('colgado'));
      const app = buildTestApp({ links });
      proxy.freeze();
      // Si esto fallara, el test no probaría el caso «colgado» sino el atajo de desconectado.
      expect(hung.redis.isReady).toBe(true);

      const startedAt = performance.now();
      const res = await app.request('/colgado');
      const elapsedMs = performance.now() - startedAt;

      expect(res.status).toBe(302);
      // Una sola espera de 200 ms (la lectura): la escritura en caché tras el fallo no se espera.
      expect(elapsedMs).toBeLessThan(400);
      expect((await postgresLinks.findByCode('colgado' as ShortCode))?.clicks).toBe(1);
    } finally {
      hung.close();
      await proxy.close();
    }
  });

  it('con Redis colgado avisa una vez por racha de fallos, no en cada visita', async () => {
    const target = new URL(testRedisUrl);
    const proxy = await startFreezableProxy({ host: target.hostname, port: Number(target.port) });
    const hung = connectTestRedis(proxy.url);
    const warnings: string[] = [];
    try {
      await hung.connect();
      const links = cachedLinkRepository({
        links: postgresLinks,
        redis: hung.redis,
        ttlSeconds: TTL_SECONDS,
        logger: pino({ level: 'warn' }, { write: (line: string) => warnings.push(line) }),
      });
      await postgresLinks.insert(aLink('avisos'));
      proxy.freeze();

      for (let i = 0; i < 3; i++) {
        expect(await links.findByCode('avisos' as ShortCode)).not.toBeNull();
      }
      // Margen para que venzan también las escrituras en caché.
      await sleep(300);

      expect(warnings).toHaveLength(1);
    } finally {
      hung.close();
      await proxy.close();
    }
  });
});
