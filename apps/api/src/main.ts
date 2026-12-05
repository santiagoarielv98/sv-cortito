// Composition root: el único sitio donde se crean y se conectan las dependencias.
import { randomBytes } from 'node:crypto';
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
import { createPool, isDatabaseReachable } from './infrastructure/database/pool.ts';
import { postgresLinkRepository } from './infrastructure/database/postgres-link-repository.ts';
import { createApp } from './infrastructure/http/app.ts';

const config = loadConfig(process.env);
const logger = pino({ level: config.logLevel });
const pool = createPool(config.databaseUrl);
const links = postgresLinkRepository(drizzle(pool));
const clock = () => new Date();

const app = createApp({
  isDatabaseReachable: () => isDatabaseReachable(pool),
  createLink: createLinkUseCase({
    links,
    clock,
    // crypto.randomBytes y no Math.random: los códigos no deben poder predecirse (ADR 0002).
    generateCode: () => generateShortCode((size) => randomBytes(size)),
    ownHost: config.publicBaseUrl.host,
  }),
  resolveLink: resolveLinkUseCase({ links, clock }),
  listLinks: listLinksUseCase({ links }),
  getLinkStats: getLinkStatsUseCase({ links }),
  publicBaseUrl: config.publicBaseUrl,
  adminApiKey: config.adminApiKey,
  logger,
  webDistDir: config.webDistDir === null ? null : resolve(config.webDistDir),
});

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info({ port: info.port }, 'api listening');
});

// Docker manda SIGTERM al parar: cerrar conexiones antes de salir evita peticiones cortadas.
function shutdown(signal: NodeJS.Signals): void {
  logger.info({ signal }, 'shutting down');
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
