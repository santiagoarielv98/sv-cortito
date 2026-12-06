import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { count, eq } from 'drizzle-orm';
import { pino, type Logger } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { LinkRepository } from '../../application/ports.ts';
import type { Click } from '../../domain/click.ts';
import type { ShortCode } from '../../domain/short-code.ts';
import { connectTestDatabase } from '../../test-support/database.ts';
import { startFreezableProxy } from '../../test-support/freezable-proxy.ts';
import { connectTestRedis, testRedisUrl } from '../../test-support/redis.ts';
import { buildTestApp } from '../../test-support/test-app.ts';
import type { RedisClient } from '../cache/redis-client.ts';
import { postgresLinkRepository } from '../database/postgres-link-repository.ts';
import { clicks } from '../database/schema.ts';
import { toClickEventFields } from './click-event.ts';
import { clickQueueConsumer, type ClickQueueConsumer } from './click-queue-consumer.ts';
import { queuedLinkRepository } from './queued-link-repository.ts';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

const { pool, db, truncate } = connectTestDatabase();
const { redis, connect, flush, close } = connectTestRedis();
const postgresLinks = postgresLinkRepository(db);
const silent: Logger = pino({ level: 'silent' });

// Nombres únicos por test: ni otra API conectada al mismo Redis ni otro fichero les afectan.
let stream: string;
let group: string;
// Lo que cada test abre (clientes, consumidores, proxies) se cierra al acabar, aunque falle.
let cleanups: (() => Promise<void> | void)[] = [];

beforeAll(connect);
beforeEach(async () => {
  await truncate();
  await flush();
  stream = `click-events-test-${randomUUID()}`;
  group = `click-recorder-test-${randomUUID()}`;
});
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  cleanups = [];
});
afterAll(async () => {
  close();
  await pool.end();
});

function warningsLogger(warnings: string[]): Logger {
  return pino({ level: 'warn' }, { write: (line: string) => warnings.push(line) });
}

/** Todas las líneas desde `debug`: el bucle anota en `debug` cada pausa antes de reintentar. */
function debugLogger(lines: string[]): Logger {
  return pino({ level: 'debug' }, { write: (line: string) => lines.push(line) });
}

const isWarning = (line: string): boolean => line.includes('"level":40');

/** Vueltas del bucle que acabaron en pausa: lo observable de «ha reintentado», sin `sleep`. */
const retries = (lines: string[]): number =>
  lines.filter((line) => line.includes('click queue consumer waiting before retrying')).length;

async function insertLink(code: string): Promise<ShortCode> {
  await postgresLinks.insert({
    code: code as ShortCode,
    targetUrl: 'https://example.com/',
    createdAt: new Date('2026-12-01T12:00:00.000Z'),
    expiresAt: null,
    clicks: 0,
  });
  return code as ShortCode;
}

function aClick(code: ShortCode, overrides: Partial<Click> = {}): Click {
  return {
    eventId: randomUUID(),
    code,
    clickedAt: new Date('2026-12-06T10:00:00.000Z'),
    device: 'desktop',
    country: null,
    ...overrides,
  };
}

function queued(client: RedisClient = redis, logger = silent): LinkRepository {
  return queuedLinkRepository({ links: postgresLinks, redis: client, stream, logger });
}

/** Un consumidor con su propia conexión, como en main.ts. Se detiene (y la cierra) al acabar el test. */
async function newConsumer(
  options: {
    logger?: Logger;
    connected?: boolean;
    links?: LinkRepository;
    /** Para conectar a través del proxy congelable. */
    redisUrl?: string;
    /** Los tiempos de producción en vez de los cortos de los tests. */
    productionTimings?: boolean;
    stopTimeoutMs?: number;
    /** Alto para que XAUTOCLAIM no se adelante a releer los pendientes propios. */
    claimIdleMs?: number;
  } = {},
): Promise<{ consumer: ClickQueueConsumer; client: ReturnType<typeof connectTestRedis> }> {
  const client = connectTestRedis(options.redisUrl);
  if (options.connected ?? true) await client.connect();
  const timings = options.productionTimings
    ? {}
    : {
        blockMs: 100,
        commandTimeoutMs: 300,
        readTimeoutMarginMs: 300,
        retryDelayMs: 50,
        maxRetryDelayMs: 200,
        ...(options.stopTimeoutMs === undefined ? {} : { stopTimeoutMs: options.stopTimeoutMs }),
      };
  const consumer = clickQueueConsumer({
    redis: client.redis,
    links: options.links ?? postgresLinks,
    logger: options.logger ?? silent,
    stream,
    group,
    consumerName: `test-${randomUUID()}`,
    claimIdleMs: options.claimIdleMs ?? 100,
    claimIntervalMs: 50,
    ...timings,
  });
  cleanups.push(async () => {
    await consumer.stop();
    client.close();
  });
  return { consumer, client };
}

/** Procesa lotes sin esperar hasta que no queda nada: «vaciar la cola», sin `sleep`. */
async function drain(consumer: ClickQueueConsumer): Promise<void> {
  while ((await consumer.processBatch()) > 0);
}

async function counter(code: ShortCode): Promise<number | undefined> {
  return (await postgresLinks.findByCode(code))?.clicks;
}

async function rows(code: ShortCode) {
  return db.select().from(clicks).where(eq(clicks.linkCode, code));
}

async function rowCount(code: ShortCode): Promise<number | undefined> {
  const [result] = await db.select({ total: count() }).from(clicks).where(eq(clicks.linkCode, code));
  return result?.total;
}

/**
 * Postgres que se cae y vuelve: mientras falla, `recordClicks` lanza como Drizzle con la conexión
 * cortada (los parámetros en el mensaje, la causa dentro) sin escribir nada. Cuenta los intentos.
 */
function flakyPostgres() {
  let isFailing = true;
  let attempts = 0;
  const links: LinkRepository = {
    ...postgresLinks,
    async recordClicks(batch) {
      attempts++;
      if (isFailing) {
        const params = batch.map((click) => `${click.code},${click.eventId}`).join(',');
        throw new Error(`Failed query: insert into "clicks" … params: ${params}`, {
          cause: new Error('Connection terminated unexpectedly'),
        });
      }
      await postgresLinks.recordClicks(batch);
    },
  };
  return {
    links,
    attempts: () => attempts,
    fail: () => {
      isFailing = true;
    },
    recover: () => {
      isFailing = false;
    },
  };
}

/** El Redis de pruebas, como destino del proxy congelable. */
function redisTarget(): { host: string; port: number } {
  const target = new URL(testRedisUrl);
  return { host: target.hostname, port: Number(target.port) };
}

async function pendingCount(): Promise<number> {
  return (await redis.xPending(stream, group)).pending;
}

/** Espera breve a algo que llega por la red sin que el test pueda esperarlo directamente. */
async function waitUntil(condition: () => Promise<boolean>, what: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await condition()) return;
    await sleep(20);
  }
  throw new Error(`${what}: no llegó a tiempo`);
}

describe('cola de clics', () => {
  it('la redirección responde 302 y el clic no está en Postgres hasta vaciar la cola', async () => {
    const code = await insertLink('encola');
    const visitedAt = new Date('2026-12-06T18:30:00.000Z');
    const app = buildTestApp({ links: queued(), now: () => visitedAt });
    const { consumer } = await newConsumer();

    const res = await app.request('/encola', { headers: { 'User-Agent': IPHONE } });

    expect(res.status).toBe(302);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await counter(code)).toBe(0);
    expect(await rowCount(code)).toBe(0);

    await drain(consumer);

    expect(await counter(code)).toBe(1);
    const [row] = await rows(code);
    expect(row?.clickedAt).toEqual(visitedAt);
    expect(row?.device).toBe('mobile');
    expect(row?.country).toBeNull();
    expect(await redis.xLen(stream)).toBe(0);
  });

  it('el país viaja por la cola y llega a la fila', async () => {
    const code = await insertLink('conpais');
    const { consumer } = await newConsumer();

    await queued().recordClicks([aClick(code, { country: 'ES', device: 'tablet' })]);
    await drain(consumer);

    const [row] = await rows(code);
    expect(row?.country).toBe('ES');
    expect(row?.device).toBe('tablet');
  });

  it('la entrada del stream tiene exactamente los cinco campos acordados, sin IP ni User-Agent', async () => {
    const code = await insertLink('campos');
    const visitedAt = new Date('2026-12-06T18:30:00.000Z');
    const app = buildTestApp({ links: queued(), now: () => visitedAt });

    await app.request('/campos', { headers: { 'User-Agent': IPHONE, 'X-Forwarded-For': '203.0.113.7' } });

    const entries = await redis.xRange(stream, '-', '+');
    expect(entries).toHaveLength(1);
    const message = { ...entries[0]?.message };
    expect(Object.keys(message).toSorted()).toEqual(['clickedAt', 'code', 'country', 'device', 'eventId']);
    expect(message).toMatchObject({
      code,
      clickedAt: '2026-12-06T18:30:00.000Z',
      device: 'mobile',
      country: '',
    });
    expect(message['eventId']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('100 redirecciones simultáneas: tras vaciar la cola, contador 100, 100 filas y el stream vacío', async () => {
    const code = await insertLink('popular');
    const app = buildTestApp({ links: queued() });
    const { consumer } = await newConsumer();

    const responses = await Promise.all(Array.from({ length: 100 }, async () => app.request('/popular')));
    expect(responses.every((res) => res.status === 302)).toBe(true);

    await drain(consumer);

    expect(await counter(code)).toBe(100);
    expect(await rowCount(code)).toBe(100);
    expect(await redis.xLen(stream)).toBe(0);
  });

  it('un evento publicado y escrito también directo (timeout ambiguo) cuenta 1 tras vaciar la cola', async () => {
    const code = await insertLink('ambiguo');
    const click = aClick(code);
    const { consumer } = await newConsumer();

    await redis.xAdd(stream, '*', toClickEventFields(click));
    await postgresLinks.recordClicks([click]);
    await drain(consumer);

    expect(await counter(code)).toBe(1);
    expect(await rowCount(code)).toBe(1);
  });

  it('los eventos publicados antes de crear el grupo se procesan', async () => {
    const code = await insertLink('temprano');
    await queued().recordClicks([aClick(code), aClick(code)]);
    expect(await redis.xLen(stream)).toBe(2);

    const { consumer } = await newConsumer();
    await drain(consumer);

    expect(await counter(code)).toBe(2);
    expect(await redis.xLen(stream)).toBe(0);
  });

  it('una entrada que no valida se confirma y se avisa; las demás del lote se escriben', async () => {
    const code = await insertLink('mezcla');
    const warnings: string[] = [];
    const { consumer } = await newConsumer({ logger: warningsLogger(warnings) });
    const badId = await redis.xAdd(stream, '*', { ...toClickEventFields(aClick(code)), device: 'nevera' });
    await queued().recordClicks([aClick(code)]);

    expect(await consumer.processBatch()).toBe(2);

    expect(await counter(code)).toBe(1);
    expect(await redis.xLen(stream)).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(badId);
  });

  it('un lote con un evento de un enlace inexistente escribe los demás, confirma y avisa sin el contenido', async () => {
    const code = await insertLink('existe');
    const warnings: string[] = [];
    const { consumer } = await newConsumer({ logger: warningsLogger(warnings) });
    await queued().recordClicks([aClick(code), aClick(code)]);
    // Un código válido pero sin enlace: Postgres rechaza la fila por la clave foránea (SQLSTATE 23503).
    const orphanId = await redis.xAdd(stream, '*', toClickEventFields(aClick('huerfano' as ShortCode)));
    await queued().recordClicks([aClick(code)]);

    expect(await consumer.processBatch()).toBe(4);

    expect(await counter(code)).toBe(3);
    expect(await rowCount(code)).toBe(3);
    expect(await redis.xLen(stream)).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(orphanId);
    expect(warnings[0]).toContain('23503');
    expect(warnings[0]).not.toContain('huerfano');
  });

  it('el bucle del consumidor escribe lo publicado sin que nadie vacíe la cola', async () => {
    const code = await insertLink('bucle');
    const { consumer } = await newConsumer();
    consumer.start();

    await queued().recordClicks([aClick(code)]);

    await waitUntil(async () => (await counter(code)) === 1, 'el clic en Postgres');
    expect(await rowCount(code)).toBe(1);
  });

  it('si Redis aún no está conectado al arrancar, el bucle espera sin avisar y procesa al conectar', async () => {
    const code = await insertLink('arranque');
    const lines: string[] = [];
    const { consumer, client } = await newConsumer({ logger: debugLogger(lines), connected: false });

    consumer.start();
    await waitUntil(async () => Promise.resolve(retries(lines) >= 2), 'varias vueltas sin conexión');
    await client.connect();
    await queued().recordClicks([aClick(code)]);

    await waitUntil(async () => (await counter(code)) === 1, 'el clic en Postgres');
    // La caída ya la avisa el cliente de Redis: el consumidor no añade otro aviso en cada arranque.
    expect(lines.filter(isWarning)).toHaveLength(0);
  });

  it('si XGROUP CREATE falla, el bucle avisa una vez y lo reintenta hasta que funciona', async () => {
    const code = await insertLink('reintento');
    const lines: string[] = [];
    const { consumer } = await newConsumer({ logger: debugLogger(lines) });
    // Una clave de otro tipo con el nombre del stream: XGROUP CREATE falla con WRONGTYPE.
    await redis.set(stream, 'no soy un stream');

    consumer.start();
    await waitUntil(async () => Promise.resolve(retries(lines) >= 3), 'varios intentos fallidos');
    await redis.del(stream);
    await queued().recordClicks([aClick(code)]);

    await waitUntil(async () => (await counter(code)) === 1, 'el clic en Postgres');
    // Varios intentos fallidos, un solo aviso por racha.
    const warnings = lines.filter(isWarning);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('WRONGTYPE');
  });

  it('si el grupo desaparece (un FLUSHDB), lo vuelve a crear y sigue procesando', async () => {
    const code = await insertLink('vaciado');
    const { consumer } = await newConsumer();
    await drain(consumer);
    await flush();
    await queued().recordClicks([aClick(code)]);

    // El primer intento se encuentra con NOGROUP; el siguiente recrea el grupo y lee.
    await expect(consumer.processBatch()).rejects.toThrow(/NOGROUP/);
    await drain(consumer);

    expect(await counter(code)).toBe(1);
  });

  it('detener el consumidor cierra su conexión', async () => {
    const { consumer, client } = await newConsumer();
    consumer.start();

    await consumer.stop();

    expect(client.redis.isOpen).toBe(false);
  });

  it('detener el consumidor con un lote en curso espera a que quede escrito y confirmado', async () => {
    const code = await insertLink('apagado');
    let releaseWrite = (): void => undefined;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let isWriting = false;
    const slowPostgres: LinkRepository = {
      ...postgresLinks,
      async recordClicks(batch) {
        isWriting = true;
        await writeGate;
        await postgresLinks.recordClicks(batch);
      },
    };
    const { consumer, client } = await newConsumer({ links: slowPostgres });
    consumer.start();
    await queued().recordClicks([aClick(code)]);
    await waitUntil(async () => Promise.resolve(isWriting), 'el lote en curso');

    const stopping = consumer.stop();
    releaseWrite();
    await stopping;

    expect(await counter(code)).toBe(1);
    expect(await redis.xLen(stream)).toBe(0);
    expect(await pendingCount()).toBe(0);
    expect(client.redis.isOpen).toBe(false);
  });

  it('con Postgres colgado a mitad de lote, stop() no espera más del tope y el lote sigue pendiente', async () => {
    const code = await insertLink('pgcolgado');
    let isWriting = false;
    const hungPostgres: LinkRepository = {
      ...postgresLinks,
      async recordClicks() {
        isWriting = true;
        // Nunca termina: una consulta que Postgres no contesta.
        await new Promise<never>(() => undefined);
      },
    };
    const { consumer, client } = await newConsumer({ links: hungPostgres, stopTimeoutMs: 200 });
    consumer.start();
    await queued().recordClicks([aClick(code)]);
    await waitUntil(async () => Promise.resolve(isWriting), 'el lote en curso');

    const startedAt = performance.now();
    await consumer.stop();
    const elapsedMs = performance.now() - startedAt;

    expect(elapsedMs).toBeLessThan(1000);
    expect(client.redis.isOpen).toBe(false);
    // Sin confirmar: lo reclamará el siguiente arranque.
    expect(await pendingCount()).toBe(1);
  });
});

describe('consumidor con Postgres caído', () => {
  it('los eventos siguen pendientes; cuando vuelve, se escriben una vez; un aviso por racha y sin datos', async () => {
    const code = await insertLink('intermitente');
    const warnings: string[] = [];
    const postgres = flakyPostgres();
    const { consumer } = await newConsumer({ logger: warningsLogger(warnings), links: postgres.links });
    await queued().recordClicks([aClick(code), aClick(code)]);

    consumer.start();
    await waitUntil(async () => Promise.resolve(postgres.attempts() >= 3), 'varios intentos fallidos');

    expect(await redis.xLen(stream)).toBe(2);
    expect(await pendingCount()).toBe(2);

    postgres.recover();
    await waitUntil(async () => (await redis.xLen(stream)) === 0, 'la cola vacía');

    expect(await counter(code)).toBe(2);
    expect(await rowCount(code)).toBe(2);
    expect(await pendingCount()).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Connection terminated unexpectedly');
    expect(warnings[0]).not.toContain(code);

    // La racha acabó con el primer lote escrito: una caída nueva vuelve a avisar.
    postgres.fail();
    const attemptsBefore = postgres.attempts();
    await queued().recordClicks([aClick(code)]);
    await waitUntil(
      async () => Promise.resolve(postgres.attempts() >= attemptsBefore + 2),
      'la segunda racha de fallos',
    );
    expect(warnings).toHaveLength(2);
  });

  it('una entrada pendiente borrada a mano con XDEL se confirma y se avisa con su id; no atasca la cola', async () => {
    const code = await insertLink('borrada');
    const warnings: string[] = [];
    const postgres = flakyPostgres();
    const { consumer } = await newConsumer({
      links: postgres.links,
      logger: warningsLogger(warnings),
      claimIdleMs: 60_000,
    });
    const deletedId = await redis.xAdd(stream, '*', toClickEventFields(aClick(code)));
    await queued().recordClicks([aClick(code)]);
    await expect(consumer.processBatch()).rejects.toThrow(/Failed query/);
    // Leída y sin confirmar: sigue en la lista de pendientes aunque ya no esté en el stream.
    await redis.xDel(stream, deletedId);
    expect(await pendingCount()).toBe(2);
    postgres.recover();

    await drain(consumer);

    expect(await counter(code)).toBe(1);
    expect(await pendingCount()).toBe(0);
    expect(await redis.xLen(stream)).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(deletedId);
  });

  it('si la API se reinicia con Postgres caído, el nuevo arranque (otro nombre) reclama los pendientes y cuenta una vez', async () => {
    const code = await insertLink('reinicio');
    const postgres = flakyPostgres();
    const previous = await newConsumer({ links: postgres.links });
    await queued().recordClicks([aClick(code), aClick(code)]);
    await expect(previous.consumer.processBatch()).rejects.toThrow(/Failed query/);
    await previous.consumer.stop();
    // Leídos por el arranque anterior y sin confirmar: `>` ya no los entrega a nadie.
    expect(await pendingCount()).toBe(2);

    const { consumer } = await newConsumer();
    consumer.start();

    await waitUntil(async () => (await redis.xLen(stream)) === 0, 'la cola vacía');
    expect(await counter(code)).toBe(2);
    expect(await rowCount(code)).toBe(2);
    expect(await pendingCount()).toBe(0);
  });

  it('si escribe el lote y falla antes de confirmar, otro consumidor lo reclama y cada clic cuenta una vez', async () => {
    const code = await insertLink('dosveces');
    const writesThenFails: LinkRepository = {
      ...postgresLinks,
      async recordClicks(batch) {
        await postgresLinks.recordClicks(batch);
        throw new Error('the process died before XACK');
      },
    };
    const crashed = await newConsumer({ links: writesThenFails });
    await queued().recordClicks([aClick(code), aClick(code), aClick(code)]);
    await expect(crashed.consumer.processBatch()).rejects.toThrow(/before XACK/);
    await crashed.consumer.stop();
    expect(await counter(code)).toBe(3);

    const { consumer } = await newConsumer();
    consumer.start();

    await waitUntil(async () => (await redis.xLen(stream)) === 0, 'la cola vacía');
    expect(await counter(code)).toBe(3);
    expect(await rowCount(code)).toBe(3);
    expect(await pendingCount()).toBe(0);
  });
});

describe('cola de clics con Redis caído o colgado', () => {
  it('con Redis caído la redirección responde 302 al momento y el clic está en Postgres', async () => {
    // Puerto 1: nadie escucha ahí, así que la conexión falla de verdad.
    const dead = connectTestRedis('redis://localhost:1');
    dead.connect().catch(() => undefined);
    cleanups.push(dead.close);
    const code = await insertLink('sinredis');
    const app = buildTestApp({ links: queued(dead.redis) });

    const startedAt = performance.now();
    const res = await app.request('/sinredis');
    const elapsedMs = performance.now() - startedAt;

    expect(res.status).toBe(302);
    // Demuestra que, con el cliente sin conectar, la visita no intenta el XADD: ni espera los 200 ms
    // del timeout ni la conexión (1 s), y escribe directo. 300 da margen a un CI lento sin dejar de
    // distinguir «no espera» de «espera al timeout» (que suma 200 ms más la escritura).
    expect(elapsedMs).toBeLessThan(300);
    expect(await counter(code)).toBe(1);
    expect(await rowCount(code)).toBe(1);
  });

  it('con Redis caído avisa una vez por racha de fallos, no en cada visita', async () => {
    const dead = connectTestRedis('redis://localhost:1');
    dead.connect().catch(() => undefined);
    cleanups.push(dead.close);
    const code = await insertLink('avisos');
    const warnings: string[] = [];
    const links = queued(dead.redis, warningsLogger(warnings));

    for (let i = 0; i < 3; i++) await links.recordClicks([aClick(code)]);

    expect(await counter(code)).toBe(3);
    expect(warnings).toHaveLength(1);
  });

  it('con Redis colgado vence a los 200 ms y escribe directo; al descongelar, el evento llega y cuenta una vez', async () => {
    const proxy = await startFreezableProxy(redisTarget());
    cleanups.push(proxy.close);
    const hung = connectTestRedis(proxy.url);
    cleanups.push(hung.close);
    await hung.connect();
    const code = await insertLink('colgado');
    const app = buildTestApp({ links: queued(hung.redis) });
    const { consumer } = await newConsumer();
    proxy.freeze();
    // Si esto fallara, el test no probaría el caso «colgado» sino el atajo de desconectado.
    expect(hung.redis.isReady).toBe(true);

    const startedAt = performance.now();
    const res = await app.request('/colgado');
    const elapsedMs = performance.now() - startedAt;

    expect(res.status).toBe(302);
    expect(elapsedMs).toBeGreaterThanOrEqual(190);
    expect(elapsedMs).toBeLessThan(400);
    expect(await counter(code)).toBe(1);

    proxy.thaw();
    await waitUntil(async () => (await redis.xLen(stream)) === 1, 'el XADD retenido');
    await drain(consumer);

    expect(await counter(code)).toBe(1);
    expect(await rowCount(code)).toBe(1);
    expect(await redis.xLen(stream)).toBe(0);
  });

  it('con el Redis del consumidor colgado un rato, el bucle avisa, sigue vivo y procesa lo pendiente al volver', async () => {
    const proxy = await startFreezableProxy(redisTarget());
    cleanups.push(proxy.close);
    const code = await insertLink('congelado');
    const warnings: string[] = [];
    const { consumer } = await newConsumer({ redisUrl: proxy.url, logger: warningsLogger(warnings) });
    consumer.start();
    await queued().recordClicks([aClick(code)]);
    await waitUntil(async () => (await counter(code)) === 1, 'el primer clic, antes de congelar');

    proxy.freeze();
    // Publicado por la conexión de la API, que no pasa por el proxy: espera en el stream.
    await queued().recordClicks([aClick(code), aClick(code)]);
    // Sin timeout, el comando en curso esperaría para siempre y no habría aviso.
    await waitUntil(async () => Promise.resolve(warnings.length > 0), 'el aviso del comando vencido');
    expect(await counter(code)).toBe(1);

    proxy.thaw();
    await waitUntil(async () => (await counter(code)) === 3, 'los clics retenidos');
    await waitUntil(async () => (await redis.xLen(stream)) === 0, 'la cola vacía');
    expect(await rowCount(code)).toBe(3);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('did not answer');
  });

  it('con el Redis del consumidor colgado, stop() termina en menos de 6 s', { timeout: 10_000 }, async () => {
    const proxy = await startFreezableProxy(redisTarget());
    cleanups.push(proxy.close);
    const code = await insertLink('pararcolgado');
    const { consumer, client } = await newConsumer({ redisUrl: proxy.url, productionTimings: true });
    consumer.start();
    await queued().recordClicks([aClick(code)]);
    await waitUntil(async () => (await counter(code)) === 1, 'el clic, antes de congelar');

    proxy.freeze();
    const startedAt = performance.now();
    await consumer.stop();
    const elapsedMs = performance.now() - startedAt;

    expect(elapsedMs).toBeLessThan(6000);
    expect(client.redis.isOpen).toBe(false);
  });
});
