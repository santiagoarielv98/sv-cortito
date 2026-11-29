import { Hono } from 'hono';

type AppDependencies = {
  isDatabaseReachable: () => Promise<boolean>;
};

export function createApp({ isDatabaseReachable }: AppDependencies): Hono {
  const app = new Hono();

  app.get('/health', async (c) => {
    if (!(await isDatabaseReachable())) {
      return c.json({ status: 'unavailable', database: 'down' }, 503);
    }
    return c.json({ status: 'ok', database: 'up' }, 200);
  });

  return app;
}
