// Composition root: el único sitio donde se crean y se conectan las dependencias.
import { randomBytes, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import { createLinkUseCase } from './application/create-link.ts';
import { getLinkStatsUseCase } from './application/get-link-stats.ts';
import { listLinksUseCase } from './application/list-links.ts';
import { resolveLinkUseCase } from './application/resolve-link.ts';
import { loadConfig } from './config.ts';
import { generateShortCode } from './domain/short-code.ts';
import { cachedLinkRepository } from './infrastructure/cache/cached-link-repository.ts';
import { createRedisClient } from './infrastructure/cache/redis-client.ts';
import { clickQueueConsumer } from './infrastructure/click-queue/click-queue-consumer.ts';
import { queuedLinkRepository } from './infrastructure/click-queue/queued-link-repository.ts';
import { createPool, isDatabaseReachable } from './infrastructure/database/pool.ts';
import { postgresLinkRepository } from './infrastructure/database/postgres-link-repository.ts';
import { createApp } from './infrastructure/http/app.ts';
import { socketAddress } from './infrastructure/http/socket-client.ts';
import { redisRateLimiter } from './infrastructure/rate-limit/redis-rate-limiter.ts';

const config = loadConfig(process.env);
const logger = pino({ level: config.logLevel });
const pool = createPool(config.databaseUrl);
const postgresLinks = postgresLinkRepository(drizzle(pool));
const clock = () => new Date();
// Redis solo si lo usa la caché (TTL > 0, ADR 0010), el límite de visitas o la cola de clics; si no,
// como en la v2. config.ts ya impide pedir el límite o la cola sin REDIS_URL.
const redisUrl =
  config.linkCacheTtlSeconds > 0 || config.rateLimitPerMinute > 0 || config.clickQueueEnabled
    ? config.redisUrl
    : null;
const redis = redisUrl === null ? null : createRedisClient(redisUrl, logger);
// Sin await: si Redis no está, la API arranca igual y la caché, el límite y la cola funcionan cuando
// conecte. Mientras tanto, los clics se escriben directo en Postgres.
redis?.connect().catch((error: unknown) => {
  logger.warn(
    { err: error },
    'redis connection abandoned, the redirect works without cache, rate limit or click queue (clicks are written directly to postgres)',
  );
});
// La cola envuelve a Postgres y la caché envuelve a la cola. El fallo abierto de la cola y el
// consumidor usan siempre postgresLinks: el repositorio decorado volvería a publicar el clic.
const recordingLinks =
  redis !== null && config.clickQueueEnabled
    ? queuedLinkRepository({ links: postgresLinks, redis, logger })
    : postgresLinks;
const links =
  redis === null || config.linkCacheTtlSeconds === 0
    ? recordingLinks
    : cachedLinkRepository({ links: recordingLinks, redis, ttlSeconds: config.linkCacheTtlSeconds, logger });
const rateLimit =
  redis === null || config.rateLimitPerMinute === 0
    ? null
    : {
        limiter: redisRateLimiter({ redis, limitPerMinute: config.rateLimitPerMinute, clock, logger }),
        identifyClient: socketAddress,
      };
// Conexión propia para el consumidor: XREADGROUP con BLOCK la deja ocupada y frenaría la caché y el
// límite. Un cliente nuevo y no redis.duplicate(): duplicate() no copia el listener de 'error', y sin
// él una caída de Redis tumbaría el proceso. Logger hijo: sus avisos de caída se distinguen de los del
// cliente principal (los dos dicen lo mismo).
const consumerRedis =
  redisUrl !== null && config.clickQueueEnabled
    ? createRedisClient(redisUrl, logger.child({ redisClient: 'click-consumer' }))
    : null;
const consumer =
  consumerRedis === null
    ? null
    : clickQueueConsumer({
        redis: consumerRedis,
        links: postgresLinks,
        logger,
        consumerName: `${hostname()}-${randomUUID()}`,
      });
// Sin await, como el cliente principal: si Redis no está, el bucle reintenta hasta que conecte. Al
// arrancar reclama los pendientes de un arranque anterior (otro nombre de consumidor) con XAUTOCLAIM.
consumerRedis?.connect().catch((error: unknown) => {
  logger.warn({ err: error }, 'click queue consumer connection abandoned, the consumer keeps retrying');
});
consumer?.start();

const app = createApp({
  isDatabaseReachable: () => isDatabaseReachable(pool),
  createLink: createLinkUseCase({
    links,
    clock,
    // crypto.randomBytes y no Math.random: los códigos no deben poder predecirse (ADR 0002).
    generateCode: () => generateShortCode((size) => randomBytes(size)),
    ownHost: config.publicBaseUrl.host,
  }),
  resolveLink: resolveLinkUseCase({ links, clock, generateEventId: randomUUID }),
  listLinks: listLinksUseCase({ links }),
  getLinkStats: getLinkStatsUseCase({ links }),
  publicBaseUrl: config.publicBaseUrl,
  adminApiKey: config.adminApiKey,
  logger,
  webDistDir: config.webDistDir === null ? null : resolve(config.webDistDir),
  rateLimit,
});

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info({ port: info.port }, 'api listening');
});

// Docker manda SIGTERM al parar: cerrar conexiones antes de salir evita peticiones cortadas.
function shutdown(signal: NodeJS.Signals): void {
  logger.info({ signal }, 'shutting down');
  // Tope global: Docker da 10 s de gracia antes del SIGKILL, y con Postgres colgado `pool.end()` (o
  // una petición HTTP que no acaba) podría esperar sin fin. A los 8 s se sale con error. `unref()`:
  // el temporizador no mantiene vivo el proceso si todo cierra antes.
  setTimeout(() => process.exit(1), 8000).unref();
  // Primero el servidor HTTP: sin visitas nuevas, no llegan clics nuevos a la cola.
  server.close(() => {
    // Después el consumidor: termina el lote en curso (escrito y confirmado) como mucho en 5 s y
    // cierra su conexión. Lo que quede sin confirmar lo reclama el siguiente arranque con XAUTOCLAIM,
    // y el event_id evita contarlo dos veces si ya se escribió.
    void (consumer?.stop() ?? Promise.resolve()).then(async () => {
      // destroy() y no close(): close() espera a que se vacíe la cola de comandos y con Redis colgado
      // no acabaría. Lo que quede pendiente es caché, recuento del límite o un XADD cuyo clic ya se
      // escribió directo en Postgres al vencer. Lanza si ya está cerrado: de ahí el `isOpen`.
      if (redis?.isOpen === true) redis.destroy();
      await pool.end();
      process.exit(0);
    });
  });
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
