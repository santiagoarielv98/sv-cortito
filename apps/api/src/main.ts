// Composition root: el único sitio donde se crean y se conectan las dependencias.
import { serve } from '@hono/node-server';
import { pino } from 'pino';
import { loadConfig } from './config.ts';
import { createPool, isDatabaseReachable } from './infrastructure/database/pool.ts';
import { createApp } from './infrastructure/http/app.ts';

const config = loadConfig(process.env);
const logger = pino({ level: config.logLevel });
const pool = createPool(config.databaseUrl);

const app = createApp({ isDatabaseReachable: () => isDatabaseReachable(pool) });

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
