import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { connectTestDatabase } from '../../test-support/database.ts';
import { authHeaders, buildTestApp } from '../../test-support/test-app.ts';
import { createPool, isDatabaseReachable } from '../database/pool.ts';
import { postgresLinkRepository } from '../database/postgres-link-repository.ts';

const { pool, db, truncate } = connectTestDatabase();
// Puerto 1: nadie escucha ahí, así que la conexión falla de verdad.
const deadPool = createPool('postgres://cortito:cortito@localhost:1/cortito');

beforeEach(truncate);
afterAll(() => Promise.all([pool.end(), deadPool.end()]));

describe('API contra Postgres real', () => {
  const app = buildTestApp({
    links: postgresLinkRepository(db),
    isDatabaseReachable: () => isDatabaseReachable(pool),
  });

  it('crea, redirige y cuenta los clics', async () => {
    const created = await app.request('/api/links', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ targetUrl: 'https://example.com/destino', alias: 'flujo' }),
    });
    expect(created.status).toBe(201);

    for (let i = 0; i < 3; i++) {
      const res = await app.request('/flujo');
      expect(res.status).toBe(302);
      expect(res.headers.get('Location')).toBe('https://example.com/destino');
    }

    const list = await app.request('/api/links', { headers: authHeaders });
    expect(await list.json()).toMatchObject({ links: [{ code: 'flujo', clicks: 3 }] });
  });

  it('/health responde 200 con la base de datos levantada', async () => {
    expect((await app.request('/health')).status).toBe(200);
  });

  it('/health responde 503 si no puede conectar', async () => {
    const appWithoutDatabase = buildTestApp({
      links: postgresLinkRepository(db),
      isDatabaseReachable: () => isDatabaseReachable(deadPool),
    });
    expect((await appWithoutDatabase.request('/health')).status).toBe(503);
  });
});
