import { pino } from 'pino';
import { createRedisClient } from '../infrastructure/cache/redis-client.ts';

export const testRedisUrl = process.env['REDIS_URL'] ?? 'redis://localhost:6379';

/**
 * Cliente contra el Redis de pruebas, con una función para vaciarlo y otra para cerrarlo.
 * Cada fichero de tests debe cerrar su cliente: si no, vitest no termina.
 */
export function connectTestRedis(url = testRedisUrl) {
  const redis = createRedisClient(url, pino({ level: 'silent' }));
  return {
    redis,
    connect: async () => {
      await redis.connect();
    },
    flush: async () => {
      await redis.flushDb();
    },
    close: () => {
      if (redis.isOpen) redis.destroy();
    },
  };
}
