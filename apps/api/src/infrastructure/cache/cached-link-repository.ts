import type { Logger } from 'pino';
import { z } from 'zod';
import type { LinkRepository } from '../../application/ports.ts';
import type { Link } from '../../domain/link.ts';
import type { ShortCode } from '../../domain/short-code.ts';
import type { RedisClient } from './redis-client.ts';

// JSON no tiene fechas: sin convertirlas, `isExpired` compararía un string con un Date, daría `false`
// sin error y un enlace caducado seguiría redirigiendo.
const isoDate = z.iso.datetime().transform((value) => new Date(value));
const cachedLinkSchema = z.object({
  targetUrl: z.string(),
  createdAt: isoDate,
  expiresAt: isoDate.nullable(),
  clicks: z.number().int(),
});

// Lo máximo que una visita espera a Redis antes de ir a Postgres.
const REDIS_TIMEOUT_MS = 200;

/**
 * Carrera con un temporizador. Hace falta porque el `timeout` de comando de node-redis solo cubre la
 * espera hasta que se envía, no la respuesta: con un Redis conectado pero colgado esperaría sin fin.
 */
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`redis did not answer in ${String(ms)} ms`));
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** `undefined` si no es JSON: el esquema lo rechaza igual que un JSON con otra forma. */
function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

type Dependencies = {
  links: LinkRepository;
  redis: RedisClient;
  ttlSeconds: number;
  logger: Logger;
};

/**
 * Cache-aside sobre `findByCode` (ADR 0010): primero Redis y, si no está, Postgres y se guarda con TTL.
 * Sin caché negativa (un código que no existe siempre va a Postgres) ni invalidación (los enlaces no
 * se editan). Si Redis falla, se lee de Postgres: la caché nunca rompe la redirección.
 */
export function cachedLinkRepository({ links, redis, ttlSeconds, logger }: Dependencies): LinkRepository {
  // Un aviso por racha de fallos: con Redis colgado, cada visita fallaría y llenaría los logs.
  // La racha acaba con el primer comando que responde.
  let isFailureReported = false;
  function reportFailure(error: unknown, operation: 'read' | 'write'): void {
    if (isFailureReported) return;
    isFailureReported = true;
    logger.warn({ err: error, operation }, 'link cache failing, links are read from postgres');
  }

  async function readCached(code: ShortCode): Promise<Link | null> {
    let raw: string | null;
    try {
      raw = await withTimeout(redis.get(`link:${code}`), REDIS_TIMEOUT_MS);
      isFailureReported = false;
    } catch (error) {
      reportFailure(error, 'read');
      return null;
    }
    if (raw === null) return null;
    const parsed = cachedLinkSchema.safeParse(parseJson(raw));
    if (!parsed.success) {
      logger.warn({ code }, 'invalid link in cache, reading from postgres');
      return null;
    }
    return { code, ...parsed.data };
  }

  async function writeCached(link: Link): Promise<void> {
    try {
      await withTimeout(
        redis.set(`link:${link.code}`, JSON.stringify(link), {
          expiration: { type: 'EX', value: ttlSeconds },
        }),
        REDIS_TIMEOUT_MS,
      );
      isFailureReported = false;
    } catch (error) {
      reportFailure(error, 'write');
    }
  }

  return {
    // El resto de operaciones van directas a Postgres: el listado y las estadísticas no usan la caché.
    ...links,
    async findByCode(code) {
      // Desconectado: ni se intenta. La caída ya la avisó el cliente una vez (redis-client.ts).
      if (!redis.isReady) return links.findByCode(code);
      const cached = await readCached(code);
      if (cached !== null) return cached;
      const link = await links.findByCode(code);
      // Sin await: la visita no espera a que se guarde en caché. writeCached captura sus errores.
      if (link !== null) void writeCached(link);
      return link;
    },
  };
}
