import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startFreezableProxy } from '../../test-support/freezable-proxy.ts';
import { connectTestRedis, testRedisUrl } from '../../test-support/redis.ts';
import { redisRateLimiter } from './redis-rate-limiter.ts';

const LIMIT = 3;
const CLIENT = '203.0.113.7';
// La ventana de 12:00:00 a 12:01:00 UTC; faltan 44,8 s para que acabe.
const WINDOW_START = new Date('2026-12-05T12:00:00.000Z');
const NOW = new Date('2026-12-05T12:00:15.200Z');

const { redis, connect, flush, close } = connectTestRedis();

function limiterAt(now: () => Date, logger = pino({ level: 'silent' })) {
  return redisRateLimiter({ redis, limitPerMinute: LIMIT, clock: now, logger });
}

async function visit(limiter: ReturnType<typeof limiterAt>, times: number, client = CLIENT) {
  const decisions = [];
  for (let i = 0; i < times; i++) decisions.push(await limiter(client));
  return decisions;
}

beforeAll(connect);
beforeEach(flush);
afterAll(close);

describe('redisRateLimiter', () => {
  it('deja pasar el límite y rechaza la siguiente con los segundos que faltan para la próxima ventana', async () => {
    const limiter = limiterAt(() => NOW);

    const decisions = await visit(limiter, LIMIT + 1);

    expect(decisions).toEqual([
      { isAllowed: true },
      { isAllowed: true },
      { isAllowed: true },
      { isAllowed: false, retryAfterSeconds: 45 },
    ]);
  });

  it('al final de la ventana pide esperar al menos 1 segundo', async () => {
    const limiter = limiterAt(() => new Date('2026-12-05T12:00:59.999Z'));

    const decisions = await visit(limiter, LIMIT + 1);

    expect(decisions.at(-1)).toEqual({ isAllowed: false, retryAfterSeconds: 1 });
  });

  it('la ventana siguiente empieza de cero', async () => {
    let now = NOW;
    const limiter = limiterAt(() => now);
    await visit(limiter, LIMIT + 1);

    now = new Date('2026-12-05T12:01:00.000Z');

    expect(await limiter(CLIENT)).toEqual({ isAllowed: true });
  });

  it('otro cliente empieza de cero', async () => {
    const limiter = limiterAt(() => NOW);
    await visit(limiter, LIMIT + 1);

    expect(await limiter('198.51.100.9')).toEqual({ isAllowed: true });
  });

  it('la clave de la ventana caduca cuando acaba la ventana, con el reloj de la app', async () => {
    const limiter = limiterAt(() => NOW);

    await limiter(CLIENT);

    const key = `ratelimit:${CLIENT}:${String(WINDOW_START.getTime())}`;
    expect(await redis.get(key)).toBe('1');
    // EXPIRE con los segundos que faltan (45), no EXPIREAT: Redis no conoce el reloj inyectado.
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThanOrEqual(44);
    expect(ttl).toBeLessThanOrEqual(45);
  });
});

describe('redisRateLimiter con Redis caído', () => {
  it('deja pasar las visitas y avisa una vez, sin la clave ni la IP', async () => {
    // Puerto 1: nadie escucha ahí, así que la conexión falla de verdad.
    const dead = connectTestRedis('redis://localhost:1');
    dead.connect().catch(() => undefined);
    const warnings: string[] = [];
    try {
      const limiter = redisRateLimiter({
        redis: dead.redis,
        limitPerMinute: 1,
        clock: () => NOW,
        logger: pino({ level: 'warn' }, { write: (line: string) => warnings.push(line) }),
      });

      const startedAt = performance.now();
      const decisions = await visit(limiter, 3);
      const elapsedMs = performance.now() - startedAt;

      expect(decisions).toEqual([{ isAllowed: true }, { isAllowed: true }, { isAllowed: true }]);
      expect(elapsedMs).toBeLessThan(500);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('rate limit failing');
      expect(warnings[0]).not.toContain('ratelimit:');
      expect(warnings[0]).not.toContain(CLIENT);
    } finally {
      dead.close();
    }
  });

  it('con Redis conectado pero colgado deja pasar la visita sin quedarse esperando', async () => {
    const target = new URL(testRedisUrl);
    const proxy = await startFreezableProxy({ host: target.hostname, port: Number(target.port) });
    const hung = connectTestRedis(proxy.url);
    const warnings: string[] = [];
    try {
      await hung.connect();
      const limiter = redisRateLimiter({
        redis: hung.redis,
        limitPerMinute: 1,
        clock: () => NOW,
        logger: pino({ level: 'warn' }, { write: (line: string) => warnings.push(line) }),
      });
      proxy.freeze();

      const startedAt = performance.now();
      const decision = await limiter(CLIENT);
      const elapsedMs = performance.now() - startedAt;

      expect(decision).toEqual({ isAllowed: true });
      expect(elapsedMs).toBeLessThan(400);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).not.toContain(CLIENT);
    } finally {
      hung.close();
      await proxy.close();
    }
  });
});
