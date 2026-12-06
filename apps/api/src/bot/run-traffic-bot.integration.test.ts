import { randomUUID } from 'node:crypto';
import { count, eq, lt, max, min } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createLinkUseCase } from '../application/create-link.ts';
import type { LinkStats } from '../application/get-link-stats.ts';
import { resolveLinkUseCase } from '../application/resolve-link.ts';
import type { ShortCode } from '../domain/short-code.ts';
import { postgresLinkRepository } from '../infrastructure/database/postgres-link-repository.ts';
import { clicks, links } from '../infrastructure/database/schema.ts';
import { connectTestDatabase } from '../test-support/database.ts';
import { authHeaders, buildTestApp, TEST_BASE_URL } from '../test-support/test-app.ts';
import { DEFAULT_BOT_CONFIG, type BotConfig } from './bot-config.ts';
import { runTrafficBot, type LinkTraffic } from './run-traffic-bot.ts';
import { simulatedClock } from './simulated-clock.ts';

const { pool, db, truncate } = connectTestDatabase();
const repository = postgresLinkRepository(db);
const app = buildTestApp({ links: repository });

beforeEach(truncate);
afterAll(() => pool.end());

const today = new Date('2026-12-05T15:42:00.000Z');
const windowStart = new Date('2026-12-02T00:00:00.000Z');
const windowEnd = new Date('2026-12-05T00:00:00.000Z');
const config: BotConfig = { ...DEFAULT_BOT_CONFIG, seed: 1234, links: 4, clicks: 200, days: 3 };

/** Igual que traffic-bot.ts: casos de uso reales, repositorio de Postgres y reloj simulado. */
function launchBot(botConfig: BotConfig) {
  const clock = simulatedClock(today);
  return runTrafficBot(
    {
      links: repository,
      createLink: createLinkUseCase({
        links: repository,
        clock: clock.now,
        generateCode: () => {
          throw new Error('El bot no debería pedir códigos aleatorios');
        },
        ownHost: TEST_BASE_URL.host,
      }),
      resolveLink: resolveLinkUseCase({ links: repository, clock: clock.now, generateEventId: randomUUID }),
      clock,
      today,
    },
    botConfig,
  );
}

async function launchBotOrFail(botConfig: BotConfig) {
  const result = await launchBot(botConfig);
  if (!result.ok) throw new Error(`El bot falló: ${result.error}`);
  return result.value;
}

/** Las estadísticas de la API con la misma forma que el resumen del bot. */
async function statsAsTraffic(code: string): Promise<LinkTraffic> {
  const res = await app.request(`/api/links/${code}/stats`, { headers: authHeaders });
  expect(res.status).toBe(200);
  const stats = (await res.json()) as LinkStats;
  return {
    code: stats.code,
    clicks: stats.totalClicks,
    byCountry: Object.fromEntries(stats.byCountry.map((entry) => [String(entry.country), entry.clicks])),
    byDevice: Object.fromEntries(stats.byDevice.map((entry) => [entry.device, entry.clicks])),
    byHour: stats.byHour.map((entry) => entry.clicks),
  };
}

async function countRows() {
  const [linkRows] = await db.select({ total: count() }).from(links);
  const [clickRows] = await db.select({ total: count() }).from(clicks);
  return { links: linkRows?.total, clicks: clickRows?.total };
}

// Cada lanzamiento hace cientos de redirecciones de verdad, una tras otra.
describe('bot de tráfico contra Postgres real', { timeout: 30_000 }, () => {
  it('las estadísticas devuelven, cifra a cifra, lo que imprime el bot', async () => {
    const summary = await launchBotOrFail(config);

    expect(summary.links.map((link) => link.code)).toEqual([
      'bot-1234-1',
      'bot-1234-2',
      'bot-1234-3',
      'bot-1234-4',
    ]);
    expect(summary.links.reduce((sum, link) => sum + link.clicks, 0)).toBe(200);
    for (const link of summary.links) {
      expect(await statsAsTraffic(link.code)).toEqual(link);
    }
  });

  it('con la misma semilla genera exactamente el mismo tráfico', async () => {
    const first = await launchBotOrFail(config);
    await truncate();

    const second = await launchBotOrFail(config);

    expect(second).toEqual(first);
  });

  it('el primer enlace se lleva muchos más clics que el último (pesos 1, 1/2, 1/3…)', async () => {
    const [first, , , last] = (await launchBotOrFail(config)).links;

    // Pesos 1 y 1/4 sobre 25/12: en torno a 96 y 24 clics de 200.
    expect(first?.clicks).toBeGreaterThan(2 * (last?.clicks ?? 0));
  });

  it('una semilla ya usada falla sin escribir nada, aunque solo exista uno de sus enlaces', async () => {
    await launchBotOrFail({ ...config, links: 2 });
    const before = await countRows();

    const result = await launchBot(config);

    expect(result).toEqual({ ok: false, error: 'seed-already-used' });
    expect(await countRows()).toEqual(before);
    expect(await repository.findByCode('bot-1234-3' as ShortCode)).toBeNull();
  });

  it('crea los enlaces al inicio de la ventana y ningún clic es anterior a su enlace', async () => {
    await launchBotOrFail(config);

    const createdAt = await db.selectDistinct({ createdAt: links.createdAt }).from(links);
    expect(createdAt).toEqual([{ createdAt: windowStart }]);
    const [early] = await db
      .select({ total: count() })
      .from(clicks)
      .innerJoin(links, eq(clicks.linkCode, links.code))
      .where(lt(clicks.clickedAt, links.createdAt));
    expect(early?.total).toBe(0);
    const range = { first: min(clicks.clickedAt), last: max(clicks.clickedAt) };
    const [bounds] = await db.select(range).from(clicks);
    expect(bounds?.first?.getTime()).toBeGreaterThanOrEqual(windowStart.getTime());
    expect(bounds?.last?.getTime()).toBeLessThan(windowEnd.getTime());
  });
});
