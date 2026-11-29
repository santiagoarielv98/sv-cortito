import { afterAll, describe, expect, it } from 'vitest';
import { createPool, isDatabaseReachable } from '../database/pool.ts';
import { createApp } from './app.ts';

const databaseUrl = process.env['DATABASE_URL'] ?? 'postgres://cortito:cortito@localhost:5432/cortito';

describe('GET /health contra Postgres real', () => {
  const pool = createPool(databaseUrl);
  // Puerto 1: nadie escucha ahí, así que la conexión falla de verdad.
  const deadPool = createPool('postgres://cortito:cortito@localhost:1/cortito');

  afterAll(async () => {
    await Promise.all([pool.end(), deadPool.end()]);
  });

  it('responde 200 con la base de datos levantada', async () => {
    const app = createApp({ isDatabaseReachable: () => isDatabaseReachable(pool) });

    const res = await app.request('/health');

    expect(res.status).toBe(200);
  });

  it('responde 503 si no puede conectar', async () => {
    const app = createApp({ isDatabaseReachable: () => isDatabaseReachable(deadPool) });

    const res = await app.request('/health');

    expect(res.status).toBe(503);
  });
});
