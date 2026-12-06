import type { Logger } from 'pino';
import { createClient } from 'redis';

/**
 * Cliente de Redis pensado para la caché (ADR 0010), el límite de visitas y la cola de clics (v4):
 * los tres pueden fallar sin romper la redirección (sin Redis, los clics se escriben directo en
 * Postgres).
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
    // El límite de espera lo pone quien usa el cliente, con `withTimeout`.
  });

  // Obligatorio: sin este listener, node-redis lanza el error y tumba el proceso.
  // Un aviso por caída, no uno por cada reintento de conexión (serían varios por segundo).
  let isOutageReported = false;
  client.on('error', (error: unknown) => {
    if (isOutageReported) return;
    isOutageReported = true;
    logger.warn(
      { err: error },
      'redis unavailable, the redirect works without cache, rate limit or click queue (clicks are written directly to postgres)',
    );
  });
  client.on('ready', () => {
    isOutageReported = false;
    logger.info('redis ready');
  });

  return client;
}

export type RedisClient = ReturnType<typeof createRedisClient>;

// Lo máximo que una visita espera a Redis antes de seguir sin él.
export const REDIS_TIMEOUT_MS = 200;

/**
 * Carrera con un temporizador. Hace falta porque el `timeout` de comando de node-redis solo cubre la
 * espera hasta que se envía, no la respuesta: con un Redis conectado pero colgado esperaría sin fin.
 */
export async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`redis did not answer in ${String(ms)} ms`));
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
