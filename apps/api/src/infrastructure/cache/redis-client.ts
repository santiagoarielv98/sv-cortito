import type { Logger } from 'pino';
import { createClient } from 'redis';

/**
 * Cliente de Redis pensado para una caché que puede fallar sin romper nada (ADR 0010).
 * No conecta: quien lo crea llama a `connect()` sin esperarlo, y mientras no esté listo los comandos
 * fallan al momento en vez de quedarse en cola.
 */
export function createRedisClient(url: string, logger: Logger) {
  const client = createClient({
    url,
    // Sin conexión, un comando falla al instante en lugar de esperar a que vuelva Redis.
    disableOfflineQueue: true,
    socket: { connectTimeout: 1000 },
    // Sin `commandOptions.timeout`: solo cubre la espera hasta enviar el comando, no la respuesta.
    // El límite de espera lo pone el decorador (cached-link-repository.ts).
  });

  // Obligatorio: sin este listener, node-redis lanza el error y tumba el proceso.
  // Un aviso por caída, no uno por cada reintento de conexión (serían varios por segundo).
  let isOutageReported = false;
  client.on('error', (error: unknown) => {
    if (isOutageReported) return;
    isOutageReported = true;
    logger.warn({ err: error }, 'redis unavailable, links are read from postgres');
  });
  client.on('ready', () => {
    isOutageReported = false;
    logger.info('redis ready');
  });

  return client;
}

export type RedisClient = ReturnType<typeof createRedisClient>;
