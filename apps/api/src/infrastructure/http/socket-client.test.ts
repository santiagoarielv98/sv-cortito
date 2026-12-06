import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { socketAddress } from './socket-client.ts';

describe('socketAddress', () => {
  it('identifica al cliente por la IP del socket e ignora X-Forwarded-For', async () => {
    const app = new Hono().get('/', (c) => c.text(socketAddress(c) ?? 'desconocido'));
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
    await new Promise<void>((resolve) => server.once('listening', resolve));
    try {
      const { port } = server.address() as AddressInfo;

      const res = await fetch(`http://127.0.0.1:${String(port)}/`, {
        headers: { 'X-Forwarded-For': '203.0.113.7' },
      });

      expect(await res.text()).toMatch(/^(::ffff:)?127\.0\.0\.1$/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
