import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';

describe('GET /health', () => {
  it('responde 200 si la base de datos responde', async () => {
    const app = createApp({ isDatabaseReachable: () => Promise.resolve(true) });

    const res = await app.request('/health');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', database: 'up' });
  });

  it('responde 503 si la base de datos no responde', async () => {
    const app = createApp({ isDatabaseReachable: () => Promise.resolve(false) });

    const res = await app.request('/health');

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'unavailable', database: 'down' });
  });
});
