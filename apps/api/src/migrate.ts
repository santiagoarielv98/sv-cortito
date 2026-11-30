// Punto de entrada de `pnpm db:migrate`: se ejecuta antes de arrancar la API (ver Dockerfile).
import { pino } from 'pino';
import { loadConfig } from './config.ts';
import { createPool } from './infrastructure/database/pool.ts';
import { runMigrations } from './infrastructure/database/migrate.ts';

const config = loadConfig(process.env);
const logger = pino({ level: config.logLevel });
const pool = createPool(config.databaseUrl);

try {
  await runMigrations(pool);
  logger.info('migrations applied');
} finally {
  await pool.end();
}
