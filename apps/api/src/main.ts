// Composition root: el único sitio donde se crean y se conectan las dependencias.
import { randomBytes, randomUUID } from 'node:crypto';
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
// Redis solo si lo usa la caché (TTL > 0, ADR 0010) o el límite de visitas; si no, como en la v2.
// config.ts ya impide pedir el límite sin REDIS_URL.
const redis =
  config.redisUrl !== null && (config.linkCacheTtlSeconds > 0 || config.rateLimitPerMinute > 0)
    ? createRedisClient(config.redisUrl, logger)
    : null;
// Sin await: si Redis no está, la API arranca igual y la caché y el límite funcionan cuando conecte.
redis?.connect().catch((error: unknown) => {
  logger.warn({ err: error }, 'redis connection abandoned, the redirect works without cache or rate limit');
});
const links =
  redis === null || config.linkCacheTtlSeconds === 0
    ? postgresLinks
    : cachedLinkRepository({ links: postgresLinks, redis, ttlSeconds: config.linkCacheTtlSeconds, logger });
const rateLimit =
  redis === null || config.rateLimitPerMinute === 0
    ? null
    : {
        limiter: redisRateLimiter({ redis, limitPerMinute: config.rateLimitPerMinute, clock, logger }),
        identifyClient: socketAddress,
      };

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
  server.close(() => {
    // destroy() y no close(): close() espera a que se vacíe la cola y con Redis colgado no acabaría.
    // Lo que quede pendiente es caché o recuento del límite, no se pierde nada. Lanza si ya está
    // cerrado: de ahí el `isOpen`.
    if (redis?.isOpen === true) redis.destroy();
    void pool.end().then(() => process.exit(0));
  });
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
